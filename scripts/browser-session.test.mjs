import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openBrowser } from './browser-session.mjs';
import { measurePage, parseArguments } from './measure-page.mjs';

const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const ARTIFACT_ROOT = resolve(PROJECT_ROOT, '.scratch/literary-performance-20261202/harness');

async function testDirectory(t, prefix) {
  await mkdir(ARTIFACT_ROOT, { recursive: true });
  const directory = await mkdtemp(join(ARTIFACT_ROOT, prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function fixture(t, { pendingRequest = false, revealMs = 0 } = {}) {
  const server = createServer((request, response) => {
    if (request.url === '/pending') {
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.write('intentionally unfinished fixture response');
      return;
    }
    if (request.url === '/fixture.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' });
      response.end('console.error("fixture console error"); queueMicrotask(() => { throw new Error("fixture runtime error"); }); document.documentElement.dataset.fixture = "ready";');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><meta charset="utf-8"><title>Fixture</title>
      <link rel="icon" href="data:,"><style>body { background:white } main { font-size:32px; ${revealMs ? 'visibility:hidden' : ''} } #loader { opacity:0 }</style>
      <div id="loader">Loading</div><main>نص قابل للقراءة</main><script src="/fixture.js"></script>
      ${pendingRequest ? '<script>fetch("/pending");</script>' : ''}
      ${revealMs ? `<script>setTimeout(() => { document.querySelector('main').style.visibility = 'visible'; }, ${revealMs});</script>` : ''}`);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}/`;
}

test('integration: reads actual Arabic fixture text through Chrome', async (t) => {
  const url = await fixture(t);
  const browser = await openBrowser();
  t.after(() => browser.close());

  await browser.command('Page.enable');
  await browser.command('Page.navigate', { url });
  await browser.waitFor(() => Boolean(document.querySelector('main')));
  const text = await browser.evaluate(() => document.querySelector('main').textContent);

  assert.equal(text, 'نص قابل للقراءة');
});

test('integration: correlates out-of-order replies and preserves JSON null', async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());

  const [slow, fast, empty] = await Promise.all([
    browser.evaluate('new Promise(resolve => setTimeout(() => resolve("slow"), 80))'),
    browser.evaluate('"fast"'),
    browser.evaluate('null'),
  ]);

  assert.deepEqual([slow, fast, empty], ['slow', 'fast', null]);
});

test('integration: rejects protocol and page exceptions with useful context', async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());

  await assert.rejects(browser.command('Fixture.doesNotExist'), /Fixture.doesNotExist/);
  await assert.rejects(browser.evaluate('throw new Error("fixture exception")'), /fixture exception/);
  assert.equal(await browser.evaluate('21 * 2'), 42);
});

test('integration: a timed-out command does not prevent later commands', async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());

  await assert.rejects(browser.evaluate('new Promise(() => {})', { timeoutMs: 60 }), /Runtime.evaluate timed out/);
  assert.equal(await browser.evaluate('"still connected"'), 'still connected');
});

test('integration: waits for a real condition and bounds an unmet condition', async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());
  await browser.evaluate('setTimeout(() => { globalThis.fixtureReady = "ready"; }, 60); true');

  assert.equal(await browser.waitFor('globalThis.fixtureReady', { timeoutMs: 2000 }), 'ready');
  await assert.rejects(browser.waitFor('false', { timeoutMs: 80, intervalMs: 10 }), /waitFor condition timed out/);
  await assert.rejects(browser.waitFor('true', { timeoutMs: 0 }), /timeoutMs must be positive/);
});

test('integration: subscriptions receive CDP events and can unsubscribe', async (t) => {
  const url = await fixture(t);
  const browser = await openBrowser();
  t.after(() => browser.close());
  await browser.command('Runtime.enable');
  const messages = [];
  const unsubscribe = browser.on('Runtime.consoleAPICalled', (event) => {
    messages.push(event.args[0]?.value);
  });

  await browser.command('Page.navigate', { url });
  await browser.waitFor('document.documentElement.dataset.fixture === "ready"');
  unsubscribe();
  await browser.evaluate('console.error("not subscribed")');

  assert.deepEqual(messages, ['fixture console error']);
});

test('integration: captures a real viewport PNG and removes the owned profile', async () => {
  const browser = await openBrowser();
  const profilePath = browser.profilePath;
  try {
    await browser.command('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
    });
    await browser.evaluate('document.body.textContent = "Screenshot fixture"');
    const screenshot = await browser.command('Page.captureScreenshot', { format: 'png' });
    const png = Buffer.from(screenshot.data, 'base64');
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 390);
    assert.equal(png.readUInt32BE(20), 844);
  } finally {
    await browser.close();
  }

  await browser.close();
  await assert.rejects(stat(profilePath), { code: 'ENOENT' });
  await assert.rejects(browser.command('Runtime.evaluate', { expression: '1' }), /closed/);
});

test('integration: process exit rejects outstanding commands and permits cleanup', async () => {
  const browser = await openBrowser();
  const pending = browser.evaluate('new Promise(() => {})');
  const rejection = assert.rejects(pending, /closed|WebSocket/);

  process.kill(browser.pid);
  await rejection;
  await browser.close();

  await assert.rejects(stat(browser.profilePath), { code: 'ENOENT' });
});

test('integration: closing the page target still cleans up the owned browser tree', async () => {
  const browser = await openBrowser();
  try {
    const { targetInfo } = await browser.command('Target.getTargetInfo');
    const outcomes = await Promise.allSettled([
      browser.evaluate('new Promise(() => {})', { timeoutMs: 5000 }),
      browser.command('Target.closeTarget', { targetId: targetInfo.targetId }),
    ]);

    assert.equal(outcomes[0].status, 'rejected');
    assert.match(outcomes[0].reason.message, /closed|WebSocket/);
  } finally {
    await browser.close();
  }

  await assert.rejects(stat(browser.profilePath), { code: 'ENOENT' });
  assert.throws(() => process.kill(browser.pid, 0), { code: 'ESRCH' });
});

test('integration: startup failure leaves no owned temporary profile', async () => {
  const root = 'C:/Users/belta/AppData/Local/Temp/opencode';
  const before = (await readdir(root)).filter((name) => name.startsWith('literary-cdp-')).sort();

  await assert.rejects(openBrowser({ chromePath: 'C:/nonexistent-fixture/chrome.exe' }), /Cannot launch Chrome/);

  const after = (await readdir(root)).filter((name) => name.startsWith('literary-cdp-')).sort();
  assert.deepEqual(after, before);
});

test('measurement CLI validates inputs and defaults to three throttled mobile runs', () => {
  const options = parseArguments(['http://127.0.0.1:8080/', 'results.json']);

  assert.equal(options.runs, 3);
  assert.equal(options.throttle, true);
  assert.equal(options.desktop, false);
  assert.throws(() => parseArguments(['file:///secret', 'out.json']), /HTTP/);
  assert.throws(() => parseArguments(['https://example.org/', 'out.json', '--runs', '0']), /runs/);
  assert.throws(() => parseArguments(['https://example.org/', 'out.json', '--unknown']), /Unknown option/);
});

test('integration: measures two cold fixture navigations and writes genuine metrics and PNGs', async (t) => {
  const url = await fixture(t);
  const directory = await testDirectory(t, 'fixture-');
  const outputPath = join(directory, 'measurement.json');

  const report = await measurePage({ url, outputPath, runs: 2, throttle: false, timeoutMs: 10_000 });

  assert.equal(report.runs?.length, 2);
  assert.equal(report.protocol.cache, 'fresh Chrome process/profile per run; HTTP cache disabled; service workers bypassed');
  assert.equal(report.protocol.throttle, false);
  assert.equal(report.summary.settledRuns, 2, JSON.stringify(report.runs.map(({ status, failures, settle }) => ({ status, failures, settle }))));
  for (const run of report.runs) {
    assert.equal(run.status, 'settled');
    assert.equal(run.page.title, 'Fixture');
    assert.equal(run.page.content.text, 'نص قابل للقراءة');
    assert.equal(run.page.loaders[0].opacity, '0');
    assert.ok(run.metrics.fcpMs > 0, 'FCP must come from a real paint');
    assert.ok(run.metrics.lcpMs > 0, 'LCP observer must see the fixture text');
    assert.ok(run.metrics.loadMs >= run.metrics.domContentLoadedMs);
    assert.ok(run.resources.some((resource) => resource.name === `${url}fixture.js`));
    assert.ok(run.resourceSummary.encodedBodyBytes > 0);
    assert.ok(run.network.requests.some((request) => request.url === `${url}fixture.js` && request.encodedDataLength > 0));
    assert.ok(run.errors.some((error) => error.kind === 'console' && error.text === 'fixture console error'));
    assert.ok(run.errors.some((error) => error.kind === 'runtime' && error.text.includes('fixture runtime error')));
    const png = await readFile(run.screenshotPath);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 390);
    assert.equal(png.readUInt32BE(20), 844);
    const persistedRun = JSON.parse(await readFile(run.runPath, 'utf8'));
    assert.equal(persistedRun.page.content.text, 'نص قابل للقراءة');
  }
  const persistedReport = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(persistedReport.summary.settledRuns, 2);
});

test('integration: a quiet loaded document cannot settle before its first contentful paint', async (t) => {
  const url = await fixture(t, { revealMs: 1800 });
  const directory = await testDirectory(t, 'delayed-paint-');
  const report = await measurePage({ url, outputPath: join(directory, 'measurement.json'), runs: 1, throttle: false, timeoutMs: 6000 });

  assert.equal(report.runs[0].status, 'settled');
  assert.ok(report.runs[0].metrics.fcpMs > 0, 'A loaded quiet page must not settle without a genuine contentful paint');
  assert.ok(report.runs[0].metrics.lcpMs > 0, 'The delayed visible text must produce a genuine LCP candidate');
});

test('integration: a persistent request yields bounded data, not a successful timing sample', async (t) => {
  const url = await fixture(t, { pendingRequest: true });
  const directory = await testDirectory(t, 'bounded-');

  const report = await measurePage({ url, outputPath: join(directory, 'bounded.json'), runs: 1, throttle: false, timeoutMs: 2500 });

  assert.equal(report.runs[0].status, 'timed-out', JSON.stringify(report.runs[0].failures));
  assert.deepEqual(report.runs[0].settle.pendingRequests, [`${url}pending`]);
  assert.equal(report.runs[0].page.content.text, 'نص قابل للقراءة');
  assert.equal(report.summary.settledRuns, 0);
  assert.equal(report.summary.timedOutRuns, 1);
  assert.equal(report.summary.fcpMs.median, null);
  assert.equal(report.summary.fcpMs.count, 0);
});

test('integration: an unreachable URL is recorded as a navigation failure', async (t) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  await new Promise((resolve) => server.close(resolve));
  const directory = await testDirectory(t, 'unreachable-');

  const report = await measurePage({ url, outputPath: join(directory, 'failed.json'), runs: 1, throttle: false, timeoutMs: 2500 });

  assert.equal(report.summary.failedRuns, 1);
  assert.match(report.runs[0].failures[0].message, /Navigation failed: net::ERR_CONNECTION_REFUSED/);
  assert.equal(report.summary.fcpMs.count, 0);
});

test('integration: the real CLI writes a throttled fixture run and exits successfully', async (t) => {
  const url = await fixture(t);
  const directory = await testDirectory(t, 'cli-');
  const outputPath = join(directory, 'cli.json');

  const { stdout } = await promisify(execFile)(process.execPath, [
    'scripts/measure-page.mjs', url, outputPath, '--runs', '1', '--timeout-ms', '15000',
  ], { cwd: PROJECT_ROOT, timeout: 30_000 });

  assert.equal(JSON.parse(stdout).settledRuns, 1);
  const report = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(report.protocol.cpuSlowdown, 4);
  assert.equal(report.protocol.network.downloadBitsPerSecond, 1_600_000);
  assert.equal(report.protocol.network.latencyMs, 150);
  assert.equal(report.runs[0].page.content.text, 'نص قابل للقراءة');
  assert.equal((await readFile(report.runs[0].screenshotPath)).readUInt32BE(16), 390);
});
