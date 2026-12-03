import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openBrowser } from './browser-session.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:8866/');
const output = resolve(process.argv[3] || '.scratch/literary-performance-20261202/reader-journeys');
const report = { url: origin.href, checks: [], requests: [], runtimeErrors: [], dialogs: [] };
let browser;
let downloadDirectory;

async function check(name, action) {
  await action();
  report.checks.push({ name, passed: true });
  console.log('PASS ' + name);
}

async function click(selector) {
  const point = await browser.evaluate(`(async () => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('Missing action: ' + ${JSON.stringify(selector)});
    element.scrollIntoView({ block: 'center' });
    const deadline = performance.now() + 10000;
    let previous, stable = 0;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const rect = element.getBoundingClientRect();
      const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const position = JSON.stringify(point);
      stable = position === previous ? stable + 1 : 0;
      previous = position;
      const hit = document.elementFromPoint(point.x, point.y);
      if (stable >= 2 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && element.contains(hit)) return point;
    }
    throw new Error('Action remained moving, hidden or covered: ' + ${JSON.stringify(selector)});
  })()`);
  await browser.command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await browser.command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
}

async function navigate(path) {
  const url = new URL(path, origin).href;
  await browser.command('Page.navigate', { url });
  await browser.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete' && Boolean(window.siteFeatures)`, { timeoutMs: 45000 });
  await browser.waitFor(() => Number(getComputedStyle(document.querySelector('#page-transition')).opacity) === 0);
  assert.match(await browser.evaluate(() => document.title), /[\u0600-\u06ff]/);
  assert.equal(await browser.evaluate(() => document.documentElement.lang), 'ar');
}

async function screenshot(name) {
  const { data } = await browser.command('Page.captureScreenshot', { format: 'png' });
  await writeFile(resolve(output, name + '.png'), Buffer.from(data, 'base64'));
}

async function waitForDownload() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const files = (await readdir(downloadDirectory)).filter(name => name.endsWith('.png'));
    if (files.length) {
      const bytes = await readFile(resolve(downloadDirectory, files[0]));
      if (bytes.length > 24) return bytes;
    }
    await delay(100);
  }
  throw new Error('The image action did not produce a completed PNG download');
}

async function navigationChecks() {
  await navigate('/');
  await check('navigation does not request optional search or capture resources', async () => {
    assert.equal(report.requests.some(url => /(?:fuse(?:\.js|\.min\.js)|html2canvas|\/js\/(?:search|screenshot)\.js|\/index\.json)/.test(url)), false);
  });
  await check('theme switches and persists the selected state', async () => {
    const previous = await browser.evaluate(() => document.documentElement.classList.contains('dark'));
    await click('#theme-toggle');
    assert.equal(await browser.evaluate(() => document.documentElement.classList.contains('dark')), !previous);
    assert.equal(await browser.evaluate(() => localStorage.getItem('theme')), previous ? 'light' : 'dark');
    await click('#theme-toggle');
  });
  await check('mobile menu opens and closes with its rendered icon changing', async () => {
    await click('#mobile-menu-toggle');
    assert.equal(await browser.evaluate(() => document.querySelector('#mobile-menu').classList.contains('open')), true);
    assert.equal(await browser.evaluate(() => document.querySelector('#hamburger-icon').classList.contains('opacity-0')), true);
    await click('#mobile-menu-toggle');
    assert.equal(await browser.evaluate(() => document.querySelector('#mobile-menu').classList.contains('open')), false);
  });
  await screenshot('home-mobile');
}

async function searchChecks() {
  await check('failed optional search leaves reading usable and can be retried', async () => {
    await browser.command('Network.setBlockedURLs', { urls: ['*/vendor/fuse-6.6.2/fuse.min.js*'] });
    await click('#search-toggle');
    await browser.command('Input.insertText', { text: '\u0648\u0637\u0646' });
    await browser.waitFor(() => document.querySelector('#search-results').textContent.includes('تعذر'), { timeoutMs: 20000 });
    await click('#close-search');
    assert.equal(await browser.evaluate(() => Number(getComputedStyle(document.querySelector('#page-transition')).opacity)), 0);
    await browser.command('Network.setBlockedURLs', { urls: [] });
    await click('#search-toggle');
    await browser.waitFor(() => document.querySelector('#search-results a'), { timeoutMs: 30000 });
    const result = await browser.evaluate(() => ({
      title: document.querySelector('#search-results h4').textContent,
      href: document.querySelector('#search-results a').href,
      category: document.querySelector('#search-results a span.text-xs').textContent
    }));
    assert.ok(result.title.length > 0);
    assert.match(result.href, /^https?:/);
    assert.ok(result.category.length > 0);
  });
  await check('reopening search reuses the successful index and Escape closes it', async () => {
    const before = report.requests.filter(url => new URL(url).pathname === '/index.json').length;
    assert.equal(before, 1);
    await click('#close-search');
    await click('#search-toggle');
    await browser.waitFor(() => document.querySelector('#search-results a'));
    assert.equal(report.requests.filter(url => new URL(url).pathname === '/index.json').length, before);
    await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await browser.evaluate(() => document.querySelector('#search-modal').classList.contains('hidden')), true);
  });
}

async function cardChecks() {
  await navigate('/quotes/');
  await check('category filtering hides other categories and All restores cards', async () => {
    const filter = await browser.evaluate(() => document.querySelector('#filter-bar button:not([data-filter="all"])')?.dataset.filter);
    assert.ok(filter, 'Expected a real quote category in the built site');
    await click('#filter-bar button:not([data-filter="all"])');
    const visible = await browser.evaluate(() => [...document.querySelectorAll('.masonry-item')].filter(item => getComputedStyle(item).display !== 'none').map(item => item.dataset.category));
    assert.ok(visible.length > 0);
    assert.ok(visible.every(category => category === filter));
    await click('#filter-bar [data-filter="all"]');
    assert.equal(await browser.evaluate(() => [...document.querySelectorAll('.masonry-item')].some(item => item.classList.contains('hidden'))), false);
  });
  await check('quote Like changes its displayed count and copy reaches the clipboard', async () => {
    const selector = '[onclick*="likeCard"]';
    const before = await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
    await click(selector);
    assert.notEqual(await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`), before);
    const copy = '[onclick*="copyQuote"]';
    const expected = await browser.evaluate(`document.querySelector(${JSON.stringify(copy)}).dataset.text`);
    await click(copy);
    await browser.waitFor(`navigator.clipboard.readText().then(text => text.replace(/\\r\\n/g, '\\n') === ${JSON.stringify(expected.replace(/\r\n/g, '\n'))})`);
  });
}

async function exportChecks() {
  const index = JSON.parse(await readFile('.scratch/literary-performance-20261202/candidate-public/index.json', 'utf8'));
  const quote = index.find(page => (page.section || page.type) === 'quotes');
  assert.ok(quote, 'Expected a real quote page in the built index');
  await navigate(new URL(quote.permalink).pathname);
  const button = '[onclick*="downloadAsImage"]';
  await check('failed export dependency restores the button for retry', async () => {
    await browser.command('Network.setBlockedURLs', { urls: ['*/vendor/html2canvas-1.4.1/html2canvas.min.js*'] });
    await click(button);
    await browser.waitFor(() => !document.querySelector('[onclick*="downloadAsImage"]').disabled && document.querySelector('script[src*="screenshot.js"]'), { timeoutMs: 20000 });
    assert.ok(report.dialogs.length > 0, 'Expected visible export failure feedback');
    assert.equal(await browser.evaluate(() => Boolean(document.querySelector('.capture-target-active'))), false);
    await browser.command('Network.setBlockedURLs', { urls: [] });
  });
  await check('retrying export produces a real PNG and leaves the reader usable', async () => {
    await click(button);
    const png = await waitForDownload();
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    report.download = { bytes: png.length, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    assert.ok(report.download.width >= 1000 && report.download.height > 0);
    await browser.waitFor(() => !document.querySelector('[onclick*="downloadAsImage"]').disabled && !document.querySelector('.capture-target-active'));
    await screenshot('quote-mobile-after-export');
  });
}

try {
  await mkdir(output, { recursive: true });
  downloadDirectory = await mkdtemp(resolve(output, 'downloads-'));
  report.downloadDirectory = downloadDirectory;
  browser = await openBrowser({ commandTimeoutMs: 65000 });
  await browser.command('Page.enable');
  await browser.command('Network.enable');
  await browser.command('Runtime.enable');
  await browser.command('Page.bringToFront');
  await browser.command('Network.setCacheDisabled', { cacheDisabled: true });
  await browser.command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await browser.command('Browser.grantPermissions', { origin: origin.origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await browser.command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDirectory });
  browser.on('Network.requestWillBeSent', event => report.requests.push(event.request.url));
  browser.on('Runtime.exceptionThrown', event => report.runtimeErrors.push(event.exceptionDetails));
  browser.on('Page.javascriptDialogOpening', event => {
    report.dialogs.push(event.message);
    browser.command('Page.handleJavaScriptDialog', { accept: true }).catch(error => { report.dialogError = String(error); });
  });
  await navigationChecks();
  await searchChecks();
  await cardChecks();
  await exportChecks();
  assert.deepEqual(report.runtimeErrors, [], 'Unexpected page JavaScript exceptions');
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = error.stack || String(error);
  console.error(report.failure);
  if (browser) await screenshot('failure').catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2));
}
