import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(root, process.env.SITE_DIR || 'public');
const basePath = '/Beltagy-poetry-website/';
const requireTools = createRequire(path.join(root, '.test-tools/package.json'));
const { chromium } = requireTools('playwright');
const libraryFiles = new Map([
    ['https://cdn.jsdelivr.net/npm/fuse.js@6.6.2', requireTools.resolve('fuse.js/dist/fuse.min.js')],
    ['https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', requireTools.resolve('html2canvas/dist/html2canvas.min.js')],
    ['https://unpkg.com/aos@2.3.1/dist/aos.js', requireTools.resolve('aos/dist/aos.js')],
    ['https://unpkg.com/aos@2.3.1/dist/aos.css', requireTools.resolve('aos/dist/aos.css')],
]);
let browser;
let server;
let origin;

before(async () => {
    server = createServer(async (request, response) => {
        try {
            const url = new URL(request.url, 'http://localhost');
            if (!url.pathname.startsWith(basePath)) throw new Error('outside site');
            let relative = decodeURIComponent(url.pathname.slice(basePath.length));
            if (!relative || relative.endsWith('/')) relative += 'index.html';
            const filename = path.resolve(output, relative);
            if (!filename.startsWith(output + path.sep)) throw new Error('outside output');
            const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
            response.setHeader('Content-Type', types[path.extname(filename)] || 'application/octet-stream');
            response.end(await readFile(filename));
        } catch {
            response.writeHead(404).end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        headless: true,
    });
});

after(async () => {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
});

async function openPage(route, indexReady, offlineExternal = false) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    await page.route('**/*', async request => {
        const url = request.request().url();
        if (url.startsWith(origin + '/')) return request.continue();
        const canonical = 'https://beltagy-mohamed.github.io' + basePath;
        if (url.startsWith(canonical)) {
            if (new URL(url).pathname === basePath + 'index.json') await indexReady;
            let relative = decodeURIComponent(new URL(url).pathname.slice(basePath.length));
            if (!relative || relative.endsWith('/')) relative += 'index.html';
            const filename = path.resolve(output, relative);
            assert.ok(filename.startsWith(output + path.sep));
            return request.fulfill({ path: filename });
        }
        const filename = libraryFiles.get(url);
        if (filename && !offlineExternal) return request.fulfill({ path: filename });
        // Never contact production or font/CDN services during regression checks.
        return request.abort();
    });
    await page.goto(origin + basePath + route);
    return page;
}

test('fresh homepage searches an Arabic title and opens its bundled detail page', async () => {
    const index = JSON.parse(await readFile(path.join(output, 'index.json'), 'utf8'));
    const entry = index.find(page => page.type === 'poetry');
    const page = await openPage('');
    try {
        await page.locator('#search-toggle').click();
        await page.locator('#search-input').fill(entry.title);
        const result = page.locator('#search-results a').filter({ hasText: entry.title }).first();
        await result.waitFor({ state: 'visible', timeout: 5000 });
        const href = await result.getAttribute('href');
        const route = new URL(href, origin).pathname;
        assert.ok(route.startsWith(basePath), 'search result must preserve the deployed subpath');
        await Promise.all([
            page.waitForURL(url => url.pathname === route),
            result.click(),
        ]);
        assert.ok((await page.locator('h1').textContent()).includes(entry.title));
    } finally {
        await page.close();
    }
});

test('search typed before the index arrives updates without a second keystroke', async () => {
    const index = JSON.parse(await readFile(path.join(output, 'index.json'), 'utf8'));
    const entry = index.find(page => page.type === 'poetry');
    let releaseIndex;
    const indexReady = new Promise(resolve => { releaseIndex = resolve; });
    const page = await openPage('', indexReady);
    try {
        await page.locator('#search-toggle').click();
        await page.locator('#search-input').fill(entry.title);
        releaseIndex();
        const result = page.locator('#search-results a').filter({ hasText: entry.title }).first();
        await result.waitFor({ state: 'visible', timeout: 5000 });
        assert.ok((await result.textContent()).includes(entry.title));
    } finally {
        releaseIndex();
        await page.close();
    }
});

test('historical packaged poem URL redirects to the maintained Arabic poem', async () => {
    const page = await openPage('poetry/انشارك-معاك-بنظم-عكس-القافية/');
    try {
        await page.waitForURL(url => decodeURIComponent(url.pathname) === basePath + 'poetry/نظم-عكس-القافية/', { timeout: 5000 });
        assert.ok((await page.locator('h1').textContent()).includes('انشارك معاك بنظم عكس القافية'));
    } finally {
        await page.close();
    }
});

test('bundled Arabic reading and local styling remain available with third parties blocked', async () => {
    const page = await openPage('poetry/سفير-البادية/', undefined, true);
    try {
        assert.ok((await page.locator('h1').textContent()).includes('سفير البادية'));
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gold-antique').trim().toLowerCase()), '#8e7036');
        assert.equal(await page.locator('h1').isVisible(), true);
    } finally {
        await page.close();
    }
});

for (const section of ['poetry', 'quotes', 'thoughts']) {
    test(`fresh ${section} page downloads a nonempty PNG using its real export button`, async () => {
        const directories = await readdir(path.join(output, section), { withFileTypes: true });
        const route = `${section}/${directories.find(entry => entry.isDirectory()).name}/`;
        const page = await openPage(route);
        try {
            const downloadEvent = page.waitForEvent('download', { timeout: 20000 });
            // Attach rejection handling immediately if clicking fails before a download.
            const outcome = downloadEvent.catch(error => ({ error }));
            await page.locator('[onclick*="downloadAsImage"]').first().click();
            const download = await outcome;
            assert.equal(download.error, undefined, 'export must produce a browser download');
            assert.match(download.suggestedFilename(), /\.png$/);
            const bytes = await readFile(await download.path());
            assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
            assert.ok(bytes.length > 1000, 'export must contain image data');
        } finally {
            await page.close();
        }
    });
}
