import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(process.env.LOADING_SOURCE_ROOT || '.');
const source = path => readFileSync(resolve(root, path), 'utf8');
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

class Element {
    constructor(tag = 'div') {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.listeners = {};
        this.style = { setProperty(name, value) { this[name] = value; } };
        this.dataset = {};
        this.value = '';
        this._text = '';
        this._html = '';
        this.disabled = false;
        const classes = new Set();
        this.classList = {
            add: (...names) => names.forEach(n => classes.add(n)),
            remove: (...names) => names.forEach(n => classes.delete(n)),
            contains: name => classes.has(name),
            toggle(name, force) {
                const on = force === undefined ? !classes.has(name) : force;
                if (on) classes.add(name); else classes.delete(name);
                return on;
            }
        };
    }
    set textContent(value) { this._text = String(value); this.children = []; this._html = ''; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set innerHTML(value) { this._html = value; this._text = ''; this.children = []; }
    get innerHTML() { return this._html; }
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
    append(...children) { children.forEach(c => this.appendChild(c)); }
    replaceChildren(...children) { this._text = ''; this._html = ''; this.children = []; this.append(...children); }
    removeChild(child) { this.children = this.children.filter(c => c !== child); child.parentNode = null; }
    remove() { this.parentNode?.removeChild(this); }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
    emit(name, event = {}) { this.listeners[name]?.forEach(cb => cb({ target: this, ...event })); }
    focus() { this.focused = true; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    click() { this.emit('click'); }
}

function environment() {
    const ids = new Map(['search-toggle', 'search-modal', 'close-search', 'search-input', 'search-results', 'page-transition'].map(id => [id, new Element()]));
    ids.get('search-modal').classList.add('hidden');
    const document = new Element();
    document.readyState = 'loading';
    document.documentElement = new Element('html');
    document.body = new Element('body');
    document.head = new Element('head');
    document.getElementById = id => ids.get(id) || null;
    document.createElement = tag => new Element(tag);
    document.createDocumentFragment = () => new Element('fragment');
    document.fonts = { ready: Promise.resolve() };
    const timers = new Map();
    let nextTimer = 1;
    const requests = [];
    const alerts = [];
    const iconRoots = [];
    const context = vm.createContext({
        document, HTMLElement: Element, URL, AbortController,
        location: { href: 'http://localhost/poetry/example/', origin: 'http://localhost' },
        navigator: {}, localStorage: { getItem: () => null, setItem() {} },
        console: { error() {}, warn() {}, log() {} },
        alert: message => alerts.push(message),
        lucide: { createIcons: options => iconRoots.push(options?.root) },
        setTimeout: (cb, delay) => { const id = nextTimer++; timers.set(id, { cb, delay }); return id; },
        clearTimeout: id => timers.delete(id),
        fetch: async url => { requests.push(url); return { ok: true, json: async () => [] }; },
        addEventListener() {}, scrollY: 0,
        siteFeatures: {
            searchScript: '/js/search.js', screenshotScript: '/js/screenshot.js',
            fuseScript: '/vendor/fuse-6.6.2.min.js', captureScript: '/vendor/html2canvas-1.4.1.min.js'
        },
        searchIndexUrl: '/index.json'
    });
    context.window = context;
    const run = path => {
        if (existsSync(resolve(root, path))) vm.runInContext(source(path), context, { filename: path });
    };
    const ready = () => { document.readyState = 'interactive'; document.emit('DOMContentLoaded'); };
    const flushTimer = delay => {
        for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.cb(); }
    };
    return { context, ids, document, run, ready, requests, alerts, timers, flushTimer, iconRoots };
}

function fakeFuse(env, items = []) {
    let constructions = 0;
    env.context.Fuse = class {
        constructor(data) { this.data = data; constructions++; }
        search() { return this.data.map(item => ({ item })); }
    };
    env.context.fetch = async url => {
        env.requests.push(url);
        return { ok: true, json: async () => items };
    };
    return () => constructions;
}

test('reading template defers ordered essentials and makes no initial optional search/capture requests', () => {
    const base = source('layouts/_default/baseof.html');
    const scripts = [...base.matchAll(/<script\b([^>]*)\bsrc=([^>]*)>/g)].map(match => match[0]);
    assert.ok(scripts.length >= 3);
    assert.ok(scripts.every(tag => /\bdefer\b/.test(tag)), 'all initial external scripts must be deferred');
    assert.ok(scripts.every(tag => !/fuse|html2canvas|js\/search\.js|js\/screenshot\.js/.test(tag)), 'optional scripts must not be fetched on navigation');
    assert.doesNotMatch(base, /(?:href|src)="https:\/\/unpkg\.com\/aos/);
    assert.match(base, /vendor\/aos-2\.3\.1\/aos\.css/);
    assert.match(base, /vendor\/aos-2\.3\.1\/aos\.js/);
    assert.ok(base.indexOf('js/feature-loader.js') < base.indexOf('$mainJs.Permalink'));
    assert.equal((base.match(/lucide\.createIcons\(/g) || []).length, 0, 'main owns the only initial icon pass');
});

test('page overlay and uninitialized AOS fail open without waiting for any script', () => {
    const base = source('layouts/_default/baseof.html');
    assert.match(base, /@keyframes\s+reading-reveal/);
    assert.match(base, /#page-transition\s*\{[^}]*animation:[^}]*reading-reveal[^}]*forwards/s);
    assert.match(base, /html:not\(\.aos-ready\)\s+\[data-aos\][^}]*opacity:\s*1/s);
    assert.match(base, /@keyframes\s+reading-reveal[^]*visibility:\s*hidden/);
});

test('script loader shares concurrent requests and retains one successful load', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    assert.equal(typeof env.context.siteFeatures.loadScript, 'function', 'optional scripts need a single-flight loader');
    const load = env.context.siteFeatures.loadScript;
    const first = load('/test.js', () => env.context.testReady);
    const second = load('/test.js', () => env.context.testReady);
    assert.equal(env.document.head.children.length, 1);
    env.context.testReady = true;
    env.document.head.children[0].onload();
    await Promise.all([first, second]);
    await load('/test.js', () => env.context.testReady);
    assert.equal(env.document.head.children.length, 1);
    assert.equal(env.timers.size, 0, 'success clears timeout');
});

test('script loader errors and timeouts release failed entries for retry', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    assert.equal(typeof env.context.siteFeatures.loadScript, 'function', 'loader must provide error recovery');
    const load = env.context.siteFeatures.loadScript;
    const first = load('/retry.js', () => env.context.retryReady);
    env.document.head.children[0].onerror();
    await assert.rejects(first, /load/i);
    assert.equal(env.document.head.children.length, 0);
    const second = load('/retry.js', () => env.context.retryReady);
    const timeout = [...env.timers.values()][0];
    assert.ok(timeout.delay > 0 && timeout.delay <= 15000, 'script timeout must be bounded');
    timeout.cb();
    await assert.rejects(second, /time/i);
    const third = load('/retry.js', () => env.context.retryReady);
    env.context.retryReady = true;
    env.document.head.children[0].onload();
    await third;
    assert.equal(env.timers.size, 0);
});

test('script load without its expected global fails and remains retryable', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    assert.equal(typeof env.context.siteFeatures.loadScript, 'function');
    const first = env.context.siteFeatures.loadScript('/broken.js', () => false);
    env.document.head.children[0].onload();
    await assert.rejects(first, /unavailable|initializ|ready/i);
    assert.equal(env.document.head.children.length, 0);
});

test('navigation initializes icons once but does not initialize or request optional features', () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    env.run('assets/js/main.js');
    env.ready();
    assert.equal(env.requests.length, 0);
    assert.equal(env.document.head.children.length, 0);
    assert.equal(env.iconRoots.length, 1);
    assert.equal(typeof env.context.downloadAsImage, 'function', 'inline export handler must be wired without loading capture');
});

test('search modal opens immediately, loads on first open only, and closes by Escape/backdrop/button', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    env.run('assets/js/main.js');
    env.ready();
    env.ids.get('search-toggle').click();
    assert.equal(env.ids.get('search-modal').classList.contains('hidden'), false);
    assert.equal(env.ids.get('search-input').focused, true);
    assert.equal(env.document.head.children.length, 1, 'opening search must request its implementation');
    let starts = 0;
    env.context.initSearch = async () => { starts++; };
    env.document.head.children[0].onload();
    await tick();
    assert.equal(starts, 1);
    env.document.emit('keydown', { key: 'Escape' });
    assert.equal(env.ids.get('search-modal').classList.contains('hidden'), true);
    env.ids.get('search-toggle').click();
    await tick();
    assert.equal(env.document.head.children.length, 1);
    env.ids.get('search-modal').click();
    assert.equal(env.ids.get('search-modal').classList.contains('hidden'), true);
    env.ids.get('search-toggle').click();
    env.ids.get('close-search').click();
    assert.equal(env.ids.get('search-modal').classList.contains('hidden'), true);
});

test('search initializes after DOMContentLoaded, caches index once, and renders typed-during-load input as text', async () => {
    const env = environment();
    const title = '<img src=x onerror=alert(1)>';
    const constructions = fakeFuse(env, [{ title, summary: '<b>نص</b>', permalink: '/poetry/example/', section: 'poetry' }]);
    env.ready();
    env.run('static/js/feature-loader.js');
    env.run('static/js/search.js');
    assert.equal(typeof env.context.initSearch, 'function', 'lazy search must expose an initializer, not a past DOMContentLoaded listener');
    assert.equal(env.requests.length, 0);
    const first = env.context.initSearch();
    const second = env.context.initSearch();
    env.ids.get('search-input').value = 'نص';
    env.ids.get('search-input').emit('input');
    await Promise.all([first, second]);
    await tick();
    assert.equal(env.requests.length, 1);
    assert.equal(constructions(), 1);
    assert.ok(env.ids.get('search-results').textContent.includes(title));
    assert.ok(env.ids.get('search-results').textContent.includes('قصيدة'), 'section schema should identify result type');
    assert.equal(env.ids.get('search-results').innerHTML, '', 'JSON text must never be interpolated into HTML');
    assert.equal(env.ids.get('search-input').listeners.input.length, 1);
    assert.ok(env.iconRoots.every(root => root === env.ids.get('search-results')));
    await env.context.initSearch();
    assert.equal(env.requests.length, 1);
});

test('failed index is visible, does not cache failure, and recovers on next input', async () => {
    const env = environment();
    fakeFuse(env, []);
    let attempt = 0;
    env.context.fetch = async () => {
        attempt++;
        if (attempt === 1) return { ok: false, status: 503, json: async () => [] };
        return { ok: true, json: async () => [{ title: 'عاد البحث', content: 'قصيدة', permalink: '/poetry/ok/', type: 'poetry' }] };
    };
    env.run('static/js/feature-loader.js');
    env.run('static/js/search.js');
    assert.equal(typeof env.context.initSearch, 'function');
    await assert.rejects(env.context.initSearch());
    assert.match(env.ids.get('search-results').textContent, /تعذر/);
    env.ids.get('search-input').value = 'عاد';
    env.ids.get('search-input').emit('input');
    await tick();
    assert.equal(attempt, 2);
    assert.match(env.ids.get('search-results').textContent, /عاد البحث/);
    assert.match(env.ids.get('search-results').textContent, /قصيدة/);
});

test('malformed index is rejected and unsafe result URL never becomes an executable link', async () => {
    const env = environment();
    fakeFuse(env, [{ title: 'bad', permalink: 'javascript:alert(1)', type: 'quotes' }, { title: 'good', permalink: '/quotes/good/', type: 'quotes' }]);
    env.run('static/js/feature-loader.js');
    env.run('static/js/search.js');
    assert.equal(typeof env.context.initSearch, 'function');
    await env.context.initSearch();
    env.ids.get('search-input').value = 'good';
    env.ids.get('search-input').emit('input');
    await tick();
    assert.doesNotMatch(env.ids.get('search-results').textContent, /bad/);
    assert.match(env.ids.get('search-results').textContent, /good/);
    assert.match(env.ids.get('search-results').textContent, /قطوف/);
    const malformed = environment();
    fakeFuse(malformed);
    malformed.context.fetch = async () => ({ ok: true, json: async () => ({ pages: [] }) });
    malformed.run('static/js/feature-loader.js');
    malformed.run('static/js/search.js');
    await assert.rejects(malformed.context.initSearch(), /index|array/i);
});

test('optional search script failure reports feedback and allows reopen to retry without blocking modal', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    env.run('assets/js/main.js');
    env.ready();
    env.ids.get('search-toggle').click();
    assert.equal(env.document.head.children.length, 1);
    env.document.head.children[0].onerror();
    await tick();
    assert.match(env.ids.get('search-results').textContent, /تعذر/);
    assert.equal(env.ids.get('search-modal').classList.contains('hidden'), false);
    env.ids.get('close-search').click();
    env.ids.get('search-toggle').click();
    assert.equal(env.document.head.children.length, 1);
    let starts = 0;
    env.context.initSearch = async () => { starts++; };
    env.document.head.children[0].onload();
    await tick();
    assert.equal(starts, 1);
});

test('export lazily loads implementation and capture library once and restores button after resource failure', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    assert.equal(typeof env.context.downloadAsImage, 'function', 'single-page export needs an initial lazy adapter');
    const button = new Element('button');
    button.innerHTML = '<span>اقتني الصورة</span>';
    const first = env.context.downloadAsImage('#capture', 'writing', button);
    assert.equal(button.disabled, true);
    assert.notEqual(button.innerHTML, '<span>اقتني الصورة</span>');
    assert.ok(env.document.head.children.length >= 1);
    env.document.head.children.find(script => script.src.includes('screenshot')).onerror();
    await first;
    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, '<span>اقتني الصورة</span>');
    assert.equal(env.alerts.length, 1);
    let captures = 0;
    env.context.captureWritingAsImage = async (selector, filename) => { assert.equal(selector, '#capture'); assert.equal(filename, 'writing'); captures++; };
    env.context.html2canvas = async () => {};
    await env.context.downloadAsImage('#capture', 'writing', button);
    await env.context.downloadAsImage('#capture', 'writing', button);
    assert.equal(captures, 2);
    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, '<span>اقتني الصورة</span>');
    assert.ok(env.iconRoots.every(root => root === button));
});

test('index timeout aborts its network request, clears timers, and allows retry', async () => {
    const env = environment();
    fakeFuse(env);
    let aborted = false;
    env.context.fetch = (url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { aborted = true; reject(new Error('index request aborted')); });
    });
    env.run('static/js/feature-loader.js');
    env.run('static/js/search.js');
    assert.equal(typeof env.context.initSearch, 'function');
    const first = env.context.initSearch();
    await tick();
    env.flushTimer(15000);
    await assert.rejects(first, /aborted/);
    assert.equal(aborted, true);
    assert.equal(env.timers.size, 0);
    fakeFuse(env, [{ title: 'تعافى', permalink: '/thoughts/ok/', type: 'thoughts' }]);
    env.ids.get('search-input').value = 'تعافى';
    await env.context.initSearch();
    assert.match(env.ids.get('search-results').textContent, /تعافى/);
    assert.match(env.ids.get('search-results').textContent, /خاطرة/);
});

test('search tolerates unknown type names and missing excerpts, caps results and clears empty queries', async () => {
    const env = environment();
    fakeFuse(env, Array.from({ length: 12 }, (_, index) => ({ title: `result ${index}`, permalink: `/thoughts/${index}/`, section: 'constructor' })));
    env.run('static/js/feature-loader.js');
    env.run('static/js/search.js');
    assert.equal(typeof env.context.initSearch, 'function');
    env.ids.get('search-input').value = 'result';
    await env.context.initSearch();
    assert.equal(env.ids.get('search-results').children.length, 8);
    env.ids.get('search-input').value = '  ';
    env.ids.get('search-input').emit('input');
    await tick();
    assert.equal(env.ids.get('search-results').children.length, 0);
    assert.equal(env.ids.get('search-results').classList.contains('hidden'), true);
});

test('concurrent exports share script requests; failed capture library restores both buttons and retries', async () => {
    const env = environment();
    env.run('static/js/feature-loader.js');
    assert.equal(typeof env.context.downloadAsImage, 'function');
    const buttons = [new Element('button'), new Element('button')];
    buttons.forEach(button => { button.innerHTML = 'original'; });
    const first = env.context.downloadAsImage('#one', 'one', buttons[0]);
    const second = env.context.downloadAsImage('#two', 'two', buttons[1]);
    assert.equal(env.document.head.children.length, 1);
    let calls = 0;
    env.context.captureWritingAsImage = async () => { calls++; };
    env.document.head.children[0].onload();
    await tick();
    assert.equal(env.document.head.children.length, 2);
    const captureScript = env.document.head.children.find(script => script.src.includes('html2canvas'));
    captureScript.onerror();
    await Promise.all([first, second]);
    buttons.forEach(button => { assert.equal(button.disabled, false); assert.equal(button.innerHTML, 'original'); });
    assert.equal(calls, 0);
    const retry = env.context.downloadAsImage('#one', 'one', buttons[0]);
    await tick();
    assert.equal(env.document.head.children.length, 2);
    env.context.html2canvas = async () => {};
    env.document.head.children.find(script => script.src.includes('html2canvas')).onload();
    await retry;
    assert.equal(calls, 1);
});

test('capture failure cleans capture class and restores feedback using the real screenshot utility', async () => {
    const env = environment();
    const element = new Element();
    env.ids.set('capture', element);
    env.context.html2canvas = async () => { throw new Error('canvas failure'); };
    env.run('static/js/feature-loader.js');
    env.run('static/js/screenshot.js');
    assert.equal(typeof env.context.captureWritingAsImage, 'function');
    const button = new Element('button');
    button.innerHTML = 'download';
    const action = env.context.downloadAsImage('capture', 'writing', button);
    await tick();
    assert.equal(element.classList.contains('capture-target-active'), true);
    env.flushTimer(800);
    await action;
    assert.equal(element.classList.contains('capture-target-active'), false);
    assert.equal(button.innerHTML, 'download');
    assert.equal(button.disabled, false);
    assert.equal(env.alerts.length, 1);
});

test('missing export target reports feedback without requesting a canvas or leaving the button disabled', async () => {
    const env = environment();
    let captures = 0;
    env.context.html2canvas = async () => { captures++; };
    env.run('static/js/feature-loader.js');
    env.run('static/js/screenshot.js');
    assert.equal(typeof env.context.captureWritingAsImage, 'function');
    const button = new Element('button');
    button.innerHTML = 'download';
    await env.context.downloadAsImage('missing', 'writing', button);
    assert.equal(captures, 0);
    assert.equal(env.alerts.length, 1);
    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, 'download');
});

test('AOS keeps its existing settings, while an AOS init exception cannot disable modal controls', () => {
    const normal = environment();
    let options;
    normal.context.AOS = { init(value) { options = value; } };
    normal.run('assets/js/main.js');
    normal.ready();
    assert.equal(JSON.stringify(options), JSON.stringify({ duration: 800, once: true, offset: 50, easing: 'ease-out-cubic' }));
    assert.equal(normal.document.documentElement.classList.contains('aos-ready'), true);
    const failure = environment();
    failure.context.AOS = { init() { throw new Error('animation init failure'); } };
    failure.run('static/js/feature-loader.js');
    failure.run('assets/js/main.js');
    assert.doesNotThrow(() => failure.ready(), 'animation failure must not prevent essential initialization');
    assert.equal(failure.document.documentElement.classList.contains('aos-ready'), false);
    failure.ids.get('search-toggle').click();
    assert.equal(failure.ids.get('search-modal').classList.contains('hidden'), false);
});

test('live inline globals remain available and dynamic copy icon work stays scoped to the button', async () => {
    const env = environment();
    env.context.navigator.clipboard = { writeText: async () => {} };
    env.run('assets/js/main.js');
    ['toggleWelcomeLike', 'copyWelcomeText', 'likeCard', 'copyQuote', 'shareQuote', 'copyThought', 'shareThought', 'handleSingleLike', 'handleSingleShare', 'handleSingleCopy'].forEach(name => assert.equal(typeof env.context[name], 'function', name));
    const button = new Element('button');
    button.dataset.text = 'قصيدة';
    button.innerHTML = 'copy';
    env.context.copyThought({ preventDefault() {}, stopPropagation() {} }, button);
    await tick();
    env.flushTimer(2000);
    assert.equal(button.innerHTML, 'copy');
    assert.equal(env.iconRoots.length, 2);
    assert.ok(env.iconRoots.every(root => root === button));
});

test('late duplicate search-script execution after a timed-out retry cannot reset the initialized index or add listeners', async () => {
    const env = environment();
    fakeFuse(env, [{ title: 'قصيدة', permalink: '/poetry/ok/', section: 'poetry' }]);
    env.run('static/js/feature-loader.js');
    env.run('static/js/search.js');
    assert.equal(typeof env.context.initSearch, 'function');
    await env.context.initSearch();
    env.run('static/js/search.js');
    await env.context.initSearch();
    assert.equal(env.requests.length, 1, 'duplicate execution must preserve the loaded index');
    assert.equal(env.ids.get('search-input').listeners.input.length, 1, 'duplicate execution must not attach a second input handler');
});
