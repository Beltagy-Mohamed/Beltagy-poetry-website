import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { openBrowser } from './browser-session.mjs';

const LOADER_SELECTOR = '#page-transition, #page-loader, #loader, #preloader, .page-loader, .preloader';
const USAGE = 'node scripts/measure-page.mjs <http(s) URL> <output.json> [--runs 3] [--no-throttle] [--desktop] [--timeout-ms 45000] [--loader-selector CSS]';
const MOBILE_VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
const DESKTOP_VIEWPORT = { width: 1365, height: 900, deviceScaleFactor: 1, mobile: false };
const THROTTLE = { cpuSlowdown: 4, latencyMs: 150, downloadBytesPerSecond: 200_000, uploadBytesPerSecond: 200_000 };

function viewportFor(options) {
  return options.desktop ? DESKTOP_VIEWPORT : MOBILE_VIEWPORT;
}

function normalizedOptions(options) {
  const parsed = new URL(options.url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new TypeError('URL must use HTTP(S), without embedded credentials');
  }
  if (typeof options.outputPath !== 'string' || !options.outputPath.trim()) throw new TypeError('outputPath is required');
  const result = {
    runs: 3, throttle: true, desktop: false, timeoutMs: 45_000, quietMs: 750,
    loaderSelector: LOADER_SELECTOR, ...options, url: parsed.href, outputPath: resolve(options.outputPath),
  };
  for (const [name, maximum] of [['runs', 20], ['timeoutMs', 300_000], ['quietMs', 10_000]]) {
    if (!Number.isInteger(result[name]) || result[name] < 1 || result[name] > maximum) {
      throw new RangeError(`${name} must be an integer between 1 and ${maximum}`);
    }
  }
  if (typeof result.throttle !== 'boolean' || typeof result.desktop !== 'boolean') throw new TypeError('throttle and desktop must be booleans');
  if (typeof result.loaderSelector !== 'string' || !result.loaderSelector.trim()) throw new TypeError('loaderSelector must be nonempty CSS');
  return result;
}

/** Parse CLI argv; throws on missing/unknown options or invalid HTTP URL/counts. */
export function parseArguments(argv) {
  if (argv.length < 2) throw new Error(USAGE);
  const options = { url: argv[0], outputPath: argv[1] };
  const valued = { '--runs': 'runs', '--timeout-ms': 'timeoutMs', '--loader-selector': 'loaderSelector' };
  for (let index = 2; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--no-throttle') options.throttle = false;
    else if (flag === '--desktop') options.desktop = true;
    else if (Object.hasOwn(valued, flag)) {
      const value = argv[++index];
      if (value === undefined) throw new Error(`Missing value for ${flag}`);
      options[valued[flag]] = flag === '--loader-selector' ? value : Number(value);
    } else throw new Error(`Unknown option: ${flag}\n${USAGE}`);
  }
  return normalizedOptions(options);
}

function installObservers() {
  const state = { fcpMs: null, lcp: null, fontsReady: false, observerErrors: [], resourceBufferFull: false };
  globalThis.__literaryMeasurement = state;
  performance.setResourceTimingBufferSize(10_000);
  performance.addEventListener('resourcetimingbufferfull', () => { state.resourceBufferFull = true; });
  const observers = [];
  const collect = (type, consume) => {
    try {
      const observer = new PerformanceObserver((list) => consume(list.getEntries()));
      observer.observe({ type, buffered: true });
      observers.push({ observer, consume });
    } catch (error) {
      state.observerErrors.push(`${type}: ${error.message}`);
    }
  };
  collect('paint', (entries) => {
    for (const entry of entries) if (entry.name === 'first-contentful-paint') state.fcpMs = entry.startTime;
  });
  collect('largest-contentful-paint', (entries) => {
    for (const entry of entries) state.lcp = {
      startTime: entry.startTime, size: entry.size, url: entry.url,
      tagName: entry.element?.tagName ?? null, elementId: entry.element?.id ?? null,
    };
  });
  state.flush = () => {
    for (const { observer, consume } of observers) consume(observer.takeRecords());
  };
  document.addEventListener('DOMContentLoaded', () => {
    document.fonts.ready.then(() => { state.fontsReady = true; });
  }, { once: true });
}

function snapshotPage(loaderSelector) {
  const observation = globalThis.__literaryMeasurement;
  observation?.flush();
  const navigation = performance.getEntriesByType('navigation')[0]?.toJSON() ?? null;
  const main = document.querySelector('main, article, [role="main"]') ?? document.body;
  const text = main?.innerText?.trim() ?? '';
  const styleOf = (element) => {
    const style = getComputedStyle(element);
    return { opacity: style.opacity, visibility: style.visibility, display: style.display, pointerEvents: style.pointerEvents };
  };
  let effectiveOpacity = 1;
  for (let element = main; element; element = element.parentElement) effectiveOpacity *= Number(getComputedStyle(element).opacity);
  return {
    metrics: {
      fcpMs: observation?.fcpMs ?? performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
      lcpMs: observation?.lcp?.startTime ?? null,
      domContentLoadedMs: navigation?.domContentLoadedEventEnd || null,
      loadMs: navigation?.loadEventEnd || null,
      ttfbMs: navigation?.responseStart || null,
    },
    navigation,
    resources: performance.getEntriesByType('resource').map((resource) => resource.toJSON()),
    observation: {
      lcp: observation?.lcp ?? null, observerErrors: observation?.observerErrors ?? ['Initialization script absent'],
      resourceBufferFull: observation?.resourceBufferFull ?? false, sampledAtMs: performance.now(),
    },
    page: {
      url: location.href, title: document.title, readyState: document.readyState,
      fontsStatus: document.fonts.status,
      bodyStyle: document.body ? styleOf(document.body) : null,
      content: {
        text: text.slice(0, 2000), textLength: text.length, effectiveOpacity,
        heading: document.querySelector('h1')?.innerText?.trim() ?? null,
        rect: main?.getBoundingClientRect().toJSON() ?? null,
      },
      loaders: [...document.querySelectorAll(loaderSelector)].map((element) => ({
        id: element.id, className: element.className, ...styleOf(element),
        rect: element.getBoundingClientRect().toJSON(),
      })),
    },
  };
}

function trackNetwork(browser) {
  const requests = new Map();
  const active = new Set();
  const errors = [];
  const redirects = [];
  const unsubscribers = [];
  const state = { requests, active, errors, redirects, lastActivity: Date.now(), droppedErrors: 0, droppedRequests: 0 };
  const addError = (error) => {
    if (errors.length < 500) errors.push(error);
    else state.droppedErrors++;
  };
  const on = (event, listener) => unsubscribers.push(browser.on(event, listener));
  on('Network.requestWillBeSent', (event) => {
    state.lastActivity = Date.now();
    if (requests.size >= 10_000 && !requests.has(event.requestId)) { state.droppedRequests++; return; }
    if (event.redirectResponse && redirects.length < 10_000) redirects.push({
      from: event.redirectResponse.url, to: event.request.url, status: event.redirectResponse.status,
    });
    requests.set(event.requestId, { requestId: event.requestId, url: event.request.url, type: event.type, encodedDataLength: null });
    active.add(event.requestId);
  });
  on('Network.responseReceived', (event) => {
    const request = requests.get(event.requestId);
    if (!request) return;
    Object.assign(request, {
      status: event.response.status, mimeType: event.response.mimeType,
      fromDiskCache: event.response.fromDiskCache, fromServiceWorker: event.response.fromServiceWorker,
    });
    if (event.response.status >= 400) addError({ kind: 'http', url: request.url, status: event.response.status });
  });
  on('Network.loadingFinished', (event) => {
    active.delete(event.requestId);
    state.lastActivity = Date.now();
    const request = requests.get(event.requestId);
    if (request) request.encodedDataLength = event.encodedDataLength;
  });
  on('Network.loadingFailed', (event) => {
    active.delete(event.requestId);
    state.lastActivity = Date.now();
    const request = requests.get(event.requestId);
    if (request) request.error = event.errorText;
    addError({ kind: 'network', url: request?.url ?? null, text: event.errorText, canceled: event.canceled ?? false });
  });
  on('Runtime.exceptionThrown', ({ exceptionDetails: detail }) => addError({
    kind: 'runtime', text: (detail.exception?.description ?? detail.text).slice(0, 4000),
    url: detail.url ?? null, lineNumber: detail.lineNumber,
  }));
  on('Runtime.consoleAPICalled', (event) => {
    if (!['error', 'warning', 'assert'].includes(event.type)) return;
    addError({ kind: 'console', level: event.type, text: event.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(' ').slice(0, 4000) });
  });
  on('Log.entryAdded', ({ entry }) => {
    if (['error', 'warning'].includes(entry.level)) addError({ kind: 'log', level: entry.level, text: entry.text.slice(0, 4000), url: entry.url });
  });
  state.stop = () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  return state;
}

async function configure(browser, options) {
  for (const method of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable']) await browser.command(method);
  await browser.command('Network.setCacheDisabled', { cacheDisabled: true });
  await browser.command('Network.setBypassServiceWorker', { bypass: true });
  await browser.command('Emulation.setDeviceMetricsOverride', viewportFor(options));
  await browser.command('Emulation.setTouchEmulationEnabled', { enabled: !options.desktop });
  await browser.command('Emulation.setCPUThrottlingRate', { rate: options.throttle ? THROTTLE.cpuSlowdown : 1 });
  if (options.throttle) await browser.command('Network.emulateNetworkConditions', {
    offline: false, latency: THROTTLE.latencyMs, downloadThroughput: THROTTLE.downloadBytesPerSecond,
    uploadThroughput: THROTTLE.uploadBytesPerSecond, connectionType: 'cellular3g',
  });
  await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${installObservers.toString()})()` });
}

async function settle(browser, network, options, deadline) {
  let readiness = null;
  while (Date.now() < deadline) {
    try {
      readiness = await browser.evaluate(() => ({
        ready: document.readyState === 'complete',
        fontsReady: Boolean(globalThis.__literaryMeasurement?.fontsReady) && document.fonts.status === 'loaded',
        paintReady: globalThis.__literaryMeasurement?.fcpMs > 0 && globalThis.__literaryMeasurement?.lcp?.startTime > 0,
        sinceLcpMs: performance.now() - (globalThis.__literaryMeasurement?.lcp?.startTime ?? 0),
      }), { timeoutMs: Math.max(1, Math.min(5000, deadline - Date.now())) });
    } catch (error) {
      if (Date.now() >= deadline && error.message.startsWith('Runtime.evaluate timed out')) break;
      throw error;
    }
    if (readiness.ready && readiness.fontsReady && readiness.paintReady && !network.active.size
      && Date.now() - network.lastActivity >= options.quietMs && readiness.sinceLcpMs >= options.quietMs) {
      return { status: 'settled', readiness, pendingRequests: [] };
    }
    await delay(Math.min(75, Math.max(0, deadline - Date.now())));
  }
  return { status: 'timed-out', readiness, pendingRequests: [...network.active].map((id) => network.requests.get(id)?.url ?? id) };
}

function summarizeResources(resources, navigation) {
  const origins = new Map();
  let encodedBodyBytes = 0;
  let transferBytes = 0;
  for (const resource of resources) {
    const origin = new URL(resource.name).origin;
    if (!origins.has(origin)) origins.set(origin, { origin, count: 0, encodedBodyBytes: 0, transferBytes: 0 });
    const group = origins.get(origin);
    group.count++;
    group.encodedBodyBytes += resource.encodedBodySize;
    group.transferBytes += resource.transferSize;
    encodedBodyBytes += resource.encodedBodySize;
    transferBytes += resource.transferSize;
  }
  return {
    count: resources.length, encodedBodyBytes, transferBytes, byOrigin: [...origins.values()],
    navigationEncodedBodyBytes: navigation?.encodedBodySize ?? null,
    navigationTransferBytes: navigation?.transferSize ?? null,
  };
}

async function capture(browser, result, options) {
  try {
    await browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))', { timeoutMs: 5000 });
    Object.assign(result, await browser.evaluate(`(${snapshotPage.toString()})(${JSON.stringify(options.loaderSelector)})`, { timeoutMs: 5000 }));
    result.resourceSummary = summarizeResources(result.resources, result.navigation);
  } catch (error) {
    result.failures.push({ phase: 'snapshot', message: error.message });
  }
  try {
    const screenshot = await browser.command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, { timeoutMs: 10_000 });
    await writeFile(result.screenshotPath, Buffer.from(screenshot.data, 'base64'));
  } catch (error) {
    result.screenshotPath = null;
    result.failures.push({ phase: 'screenshot', message: error.message });
  }
}

async function measureRun(options, index, stem) {
  const result = {
    index, startedAt: new Date().toISOString(), status: 'failed', failures: [],
    runPath: `${stem}.run-${String(index).padStart(2, '0')}.json`,
    screenshotPath: `${stem}.run-${String(index).padStart(2, '0')}.png`,
  };
  let browser;
  let network;
  try {
    browser = await openBrowser();
    result.browserVersion = await browser.command('Browser.getVersion');
    network = trackNetwork(browser);
    await configure(browser, options);
    const navigationStarted = Date.now();
    const navigation = await browser.command('Page.navigate', { url: options.url }, { timeoutMs: options.timeoutMs });
    if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
    result.settle = await settle(browser, network, options, navigationStarted + options.timeoutMs);
    result.status = result.settle.status;
    result.navigationToSettleMs = Date.now() - navigationStarted;
  } catch (error) {
    result.failures.push({ phase: 'navigation/setup', message: error.message });
  } finally {
    if (browser) {
      await capture(browser, result, options);
      if (network) {
        network.stop();
        result.errors = network.errors;
        result.network = {
          requests: [...network.requests.values()], redirects: network.redirects,
          completedEncodedBytes: [...network.requests.values()].reduce((total, request) => total + (request.encodedDataLength ?? 0), 0),
          droppedRequests: network.droppedRequests, droppedErrors: network.droppedErrors,
        };
      }
      try { await browser.close(); }
      catch (error) { result.failures.push({ phase: 'cleanup', message: error.message }); }
    } else result.screenshotPath = null;
  }
  if (result.failures.length) result.status = 'failed';
  await writeFile(result.runPath, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

function summarizeRuns(runs) {
  const summary = {
    runs: runs.length,
    settledRuns: runs.filter((run) => run.status === 'settled').length,
    timedOutRuns: runs.filter((run) => run.status === 'timed-out').length,
    failedRuns: runs.filter((run) => run.status === 'failed').length,
  };
  for (const metric of ['fcpMs', 'lcpMs', 'domContentLoadedMs', 'loadMs', 'ttfbMs']) {
    const values = runs.filter((run) => run.status === 'settled').map((run) => run.metrics?.[metric]).filter(Number.isFinite).sort((left, right) => left - right);
    const middle = Math.floor(values.length / 2);
    summary[metric] = {
      count: values.length, min: values[0] ?? null, max: values.at(-1) ?? null,
      median: values.length ? (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2 : null,
    };
  }
  return summary;
}

/**
 * Measure sequential cold Chrome navigations and persist a summary, per-run JSON,
 * and viewport PNGs beside outputPath. Options match the CLI plus quietMs (750).
 * Returns all observations, including failures; I/O/invalid options reject.
 * Navigation/cleanup failures are explicit failed runs, not successful samples.
 */
export async function measurePage(input) {
  const options = normalizedOptions(input);
  await mkdir(dirname(options.outputPath), { recursive: true });
  const stem = join(dirname(options.outputPath), basename(options.outputPath, extname(options.outputPath)));
  const report = {
    schemaVersion: 1, measuredAt: new Date().toISOString(), url: options.url,
    environment: { node: process.version, platform: process.platform, architecture: process.arch },
    protocol: {
      cache: 'fresh Chrome process/profile per run; HTTP cache disabled; service workers bypassed',
      throttle: options.throttle, cpuSlowdown: options.throttle ? THROTTLE.cpuSlowdown : 1,
      network: options.throttle ? {
        latencyMs: THROTTLE.latencyMs,
        downloadBitsPerSecond: THROTTLE.downloadBytesPerSecond * 8,
        uploadBitsPerSecond: THROTTLE.uploadBytesPerSecond * 8,
      } : null,
      viewport: viewportFor(options),
      navigationTimeoutMs: options.timeoutMs, quietMs: options.quietMs, loaderSelector: options.loaderSelector,
      completion: 'load complete + fonts.ready + observed FCP/LCP + zero tracked requests + network/LCP quiet window; otherwise bounded timeout; two animation frames before snapshot',
      timing: 'PerformanceObserver installed before navigation; navigation-relative milliseconds; LCP is last observed candidate at snapshot; no interaction',
      statistics: 'min/median/max of settled runs only; failed and bounded runs retained individually, never coerced to zero',
    },
    limitations: [
      'Local laboratory data, not field Core Web Vitals or a Lighthouse score. Headless Chrome and CPU/network emulation do not reproduce a physical device.',
      'Fresh HTTP cache/profile/process is not a cold OS/DNS/CDN/TLS/server cache. Runs are sequential; unrelated machine load can affect results.',
      'Mobile uses viewport and touch emulation, not a mobile user-agent override. See per-run Browser.getVersion userAgent.',
      'LCP is provisional at a bounded snapshot, not the final user-session LCP. Persistent requests/video can force a timeout.',
      'ResourceTiming cross-origin byte fields may be zero without Timing-Allow-Origin. CDP encoded bytes cover completed tracked requests and exclude unfinished payloads; redirects are listed separately.',
      'Top-document ResourceTiming excludes separate-frame/worker entries; page-target CDP may not include out-of-process iframe/worker traffic.',
      'Text, opacity, geometry and a viewport screenshot are evidence, not a complete visual/accessibility or feature-interaction audit. Inspect screenshots and runtime errors.',
      'Observation instrumentation and CDP polling add overhead. Screenshots occur after the metric snapshot and are not included in navigation metrics.',
    ],
    runs: [],
  };
  for (let index = 1; index <= options.runs; index++) report.runs.push(await measureRun(options, index, stem));
  report.summary = summarizeRuns(report.runs);
  await writeFile(options.outputPath, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.slice(2).includes('--help')) console.log(USAGE);
    else {
      const options = parseArguments(process.argv.slice(2));
      const report = await measurePage(options);
      console.log(JSON.stringify({ outputPath: options.outputPath, ...report.summary }, null, 2));
      process.exitCode = report.summary.failedRuns ? 1 : report.summary.timedOutRuns ? 2 : 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
