import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROFILE_ROOT = 'C:/Users/belta/AppData/Local/Temp/opencode';

function positiveTimeout(value) {
  if (!Number.isInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new RangeError('timeoutMs must be positive integer and at most 2147483647');
  }
  return value;
}

async function bounded(promise, timeoutMs, description) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${description} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function launch(profilePath, chromePath) {
  const process = spawn(chromePath, [
    '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    `--user-data-dir=${profilePath}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update',
    '--disable-default-apps', '--disable-extensions', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const state = { process, exited: false, error: null, stderr: '', closed: null };
  process.stderr.on('data', (chunk) => { state.stderr = (state.stderr + chunk).slice(-4000); });
  state.closed = new Promise((resolve) => {
    const finish = (code, signal) => {
      state.exited = true;
      process.stderr.destroy();
      resolve({ code, signal });
    };
    process.once('exit', finish);
    process.once('error', (error) => {
      state.error = error;
      finish(null, null);
    });
  });
  return state;
}

async function debuggingPort(profilePath, state, deadline) {
  while (Date.now() < deadline) {
    if (state.error) throw new Error(`Cannot launch Chrome: ${state.error.message}`, { cause: state.error });
    if (state.exited) throw new Error(`Chrome exited during startup: ${state.stderr}`);
    try {
      const text = await readFile(join(profilePath, 'DevToolsActivePort'), 'utf8');
      const port = Number(text.split(/\r?\n/)[0]);
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error.code)) throw error;
    }
    await delay(25);
  }
  throw new Error(`Chrome startup timed out: ${state.stderr}`);
}

async function stopProcess(state) {
  if (state.exited) return;
  state.process.stderr.destroy();
  try {
    await bounded(state.closed, 2500, 'Chrome graceful shutdown');
  } catch {
    if (rootHasExited(state)) return;
    await terminateTree(state);
  }
}

function rootHasExited(state) {
  if (state.exited) return true;
  try {
    process.kill(state.process.pid, 0);
    return false;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    state.process.stderr.destroy();
    state.process.unref();
    return true;
  }
}

async function terminateTree(state) {
  if (rootHasExited(state)) return;
  try {
    await promisify(execFile)('taskkill.exe', ['/PID', String(state.process.pid), '/T', '/F'], {
      windowsHide: true, timeout: 10_000,
    });
  } catch (error) {
    if (!rootHasExited(state)) throw new Error(`Cannot terminate owned Chrome tree (PID ${state.process.pid}): ${error.message}`, { cause: error });
  }
  if (rootHasExited(state)) return;
  await bounded(state.closed, 5000, `Chrome termination (PID ${state.process.pid})`);
}

async function connect(url, timeoutMs) {
  const socket = new WebSocket(url);
  try {
    await bounded(new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('CDP WebSocket connection failed')), { once: true });
      socket.addEventListener('close', () => reject(new Error('CDP WebSocket closed while connecting')), { once: true });
    }), timeoutMs, 'CDP connection');
    return socket;
  } catch (error) {
    socket.close();
    throw error;
  }
}

function transport(socket, timeoutMs) {
  let nextId = 1;
  let stopped = false;
  const pending = new Map();
  const listeners = new Map();
  const failPending = (error) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  };
  socket.addEventListener('close', () => failPending(new Error('CDP connection closed')));
  socket.addEventListener('error', () => failPending(new Error('CDP WebSocket error')));
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id !== undefined) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message} (${message.error.code})`));
      else entry.resolve(message.result);
    } else {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
    }
  });
  return {
    command(method, params = {}, options = {}) {
      const budget = positiveTimeout(options.timeoutMs ?? timeoutMs);
      if (stopped || socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP connection closed'));
      if (pending.size >= 1000) return Promise.reject(new Error('Too many pending CDP commands'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out after ${budget}ms`));
        }, budget);
        pending.set(id, { resolve, reject, timer, method });
        try {
          socket.send(JSON.stringify({ id, method, params }));
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        }
      });
    },
    on(method, listener) {
      if (typeof listener !== 'function') throw new TypeError('Event listener must be a function');
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(listener);
      return () => {
        listeners.get(method)?.delete(listener);
        if (listeners.get(method)?.size === 0) listeners.delete(method);
      };
    },
    shutdown() {
      stopped = true;
      failPending(new Error('Browser session closed'));
      listeners.clear();
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ id: nextId++, method: 'Browser.close' }));
      }
    },
  };
}

function pageUtilities(command, defaultTimeout) {
  const evaluate = async (expression, options = {}) => {
    if (typeof expression !== 'string' && typeof expression !== 'function') {
      throw new TypeError('evaluate expects a JavaScript string or zero-argument function');
    }
    const result = await command('Runtime.evaluate', {
      expression: typeof expression === 'function' ? `(${expression.toString()})()` : expression,
      returnByValue: true,
      awaitPromise: true,
    }, options);
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails;
      throw new Error(`Page evaluation failed: ${detail.exception?.description ?? detail.text}`);
    }
    return Object.hasOwn(result.result, 'value') ? result.result.value : result.result.unserializableValue;
  };
  return {
    evaluate,
    async waitFor(expression, options = {}) {
      const budget = positiveTimeout(options.timeoutMs ?? defaultTimeout);
      const interval = positiveTimeout(options.intervalMs ?? 50);
      const deadline = Date.now() + budget;
      do {
        let value;
        try {
          value = await evaluate(expression, { timeoutMs: Math.max(1, deadline - Date.now()) });
        } catch (error) {
          if (Date.now() >= deadline && error.message.startsWith('Runtime.evaluate timed out')) {
            throw new Error(`waitFor condition timed out after ${budget}ms`, { cause: error });
          }
          throw error;
        }
        if (value) return value;
        await delay(Math.min(interval, Math.max(0, deadline - Date.now())));
      } while (Date.now() < deadline);
      throw new Error(`waitFor condition timed out after ${budget}ms`);
    },
  };
}

/**
 * Launch a fresh, owned Chrome profile and one page target using Node's WebSocket.
 * Options: chromePath, startup timeoutMs, commandTimeoutMs (all milliseconds).
 * Returns command(method, params?, {timeoutMs}?), evaluate(JS/function, options?),
 * waitFor(JS/function, {timeoutMs, intervalMs}?), on(CDP event, listener), close(),
 * pid and profilePath. on() returns an unsubscribe function. Evaluation is trusted
 * caller JavaScript, not a sandbox. Commands reject on CDP errors/disconnect/timeout;
 * waitFor rejects on evaluation errors or a false condition at its deadline.
 * Always await close() in finally; startup failures clean up their own profile.
 */
export async function openBrowser(options = {}) {
  const timeoutMs = positiveTimeout(options.timeoutMs ?? 15_000);
  const commandTimeout = positiveTimeout(options.commandTimeoutMs ?? 15_000);
  const profilePath = await mkdtemp(join(PROFILE_ROOT, 'literary-cdp-'));
  let state;
  let socket;
  try {
    state = launch(profilePath, options.chromePath ?? CHROME);
    const deadline = Date.now() + timeoutMs;
    const port = await debuggingPort(profilePath, state, deadline);
    const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
      method: 'PUT', signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
    if (!response.ok) throw new Error(`Cannot create Chrome target: HTTP ${response.status}`);
    const target = await response.json();
    socket = await connect(target.webSocketDebuggerUrl, Math.max(1, deadline - Date.now()));
    const cdp = transport(socket, commandTimeout);
    state.closed.then(() => socket.close());
    let closing;
    return Object.freeze({
      pid: state.process.pid,
      profilePath,
      command: cdp.command,
      on: cdp.on,
      ...pageUtilities(cdp.command, commandTimeout),
      close() {
        closing ??= (async () => {
          try {
            cdp.shutdown();
          } finally {
            try {
              await stopProcess(state);
            } finally {
              socket.close();
              await rm(profilePath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
            }
          }
        })();
        return closing;
      },
    });
  } catch (error) {
    socket?.close();
    try {
      if (state && !state.exited) {
        await terminateTree(state);
      }
    } finally {
      await rm(profilePath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
    throw error;
  }
}
