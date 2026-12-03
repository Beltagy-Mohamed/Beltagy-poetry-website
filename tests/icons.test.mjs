import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';

const source = readFileSync(process.env.ICON_BUNDLE ?? new URL('../static/js/lucide.min.js', import.meta.url), 'utf8');
const usedNames = [
    'a-large-small', 'arrow-left', 'arrow-right', 'arrow-up-left', 'award',
    'check', 'compass', 'copy', 'feather', 'heart', 'image-down', 'lightbulb',
    'loader', 'mail', 'mail-open', 'menu', 'message-circle', 'monitor', 'moon',
    'pause', 'play', 'quote', 'scroll', 'scroll-text', 'search', 'share-2',
    'smartphone', 'sun', 'x',
];
const exportName = (name) => name.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');

class Element {
    constructor(tagName, attributes = {}) {
        this.tagName = tagName;
        this.values = { ...attributes };
        this.children = [];
        this.parentNode = null;
    }

    get attributes() {
        return Object.entries(this.values).map(([name, value]) => ({ name, value }));
    }

    get outerHTML() { return `<${this.tagName}>`; }
    setAttribute(name, value) { this.values[name] = String(value); }
    getAttribute(name) { return this.values[name] ?? null; }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    replaceChild(replacement, previous) {
        const index = this.children.indexOf(previous);
        assert.notEqual(index, -1);
        this.children[index] = replacement;
        replacement.parentNode = this;
        previous.parentNode = null;
    }

    querySelectorAll(selector) {
        const result = [];
        const attr = selector.startsWith('[') ? selector.slice(1, -1) : null;
        for (const child of this.children) {
            if (attr ? child.getAttribute(attr) !== null : child.tagName === selector) result.push(child);
            result.push(...child.querySelectorAll(selector));
        }
        return result;
    }
}

function environment() {
    const document = new Element('document');
    document.createElementNS = (_namespace, tagName) => new Element(tagName);
    const warnings = [];
    const context = { document, console: { warn: (message) => warnings.push(message) } };
    vm.runInNewContext(source, context);
    return { document, warnings, lucide: context.lucide };
}

test('initial icon payload stays below 16 KiB raw and 5 KiB gzip', () => {
    assert.ok(Buffer.byteLength(source) <= 16 * 1024, 'Initial navigation must not download the full unused Lucide catalog');
    assert.ok(gzipSync(source).length <= 5 * 1024);
});

test('all 29 used icons retain the exact original v1.16.0 geometry', () => {
    const { lucide } = environment();
    const icons = Object.fromEntries(usedNames.map((name) => {
        const key = exportName(name);
        assert.ok(lucide.icons[key], `Missing icon: ${name}`);
        return [key, lucide.icons[key]];
    }));
    const digest = createHash('sha256').update(JSON.stringify(icons)).digest('hex');
    assert.equal(digest, '93f6d70dc274d3dbd041e09accebbaf1d2e8c89b0a48d912c398bbb732be1a8f');
});

test('literal icons in every web template and feature script are included', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const { lucide } = environment();
    for (const folder of ['layouts', 'assets/js', 'static/js']) {
        for (const entry of readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })) {
            if (!entry.isFile() || !/\.(html|js)$/.test(entry.name) || entry.name === 'lucide.min.js') continue;
            const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
            for (const match of text.matchAll(/data-lucide=["']([a-z][a-z0-9-]*)["']/g)) {
                assert.ok(lucide.icons[exportName(match[1])], `${entry.name} needs ${match[1]}`);
            }
        }
    }
});

test('rendering preserves SVG defaults, inline styling, IDs and accessibility', () => {
    const { document, lucide } = environment();
    document.appendChild(new Element('i', {
        'data-lucide': 'feather', id: 'author-mark', class: 'w-5 h-5',
        style: 'color:gold', 'aria-label': 'ريشة', role: 'img',
    }));
    lucide.createIcons();
    const svg = document.children[0];
    assert.equal(svg.tagName, 'svg');
    assert.equal(svg.getAttribute('xmlns'), 'http://www.w3.org/2000/svg');
    assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
    assert.equal(svg.getAttribute('stroke'), 'currentColor');
    assert.equal(svg.getAttribute('stroke-width'), '2');
    assert.equal(svg.getAttribute('id'), 'author-mark');
    assert.equal(svg.getAttribute('style'), 'color:gold');
    assert.equal(svg.getAttribute('aria-label'), 'ريشة');
    assert.equal(svg.getAttribute('role'), 'img');
    assert.equal(svg.getAttribute('aria-hidden'), null);
    assert.equal(svg.getAttribute('class'), 'lucide lucide-feather w-5 h-5');
    assert.ok(svg.children.length > 0);
});

test('scoped icon updates do not detach menu icons outside the changed root', () => {
    const { document, lucide } = environment();
    const menu = document.appendChild(new Element('i', { 'data-lucide': 'menu' }));
    const button = document.appendChild(new Element('button'));
    button.appendChild(new Element('i', { 'data-lucide': 'check' }));
    lucide.createIcons({ root: button });
    assert.equal(document.children[0], menu);
    assert.equal(button.children[0].tagName, 'svg');
    assert.equal(button.children[0].getAttribute('aria-hidden'), 'true');
});

test('all used names including numeric suffixes render as SVGs', () => {
    const { document, lucide } = environment();
    for (const name of usedNames) document.appendChild(new Element('i', { 'data-lucide': name }));
    lucide.createIcons();
    assert.equal(document.children.length, usedNames.length);
    assert.ok(document.children.every((element) => element.tagName === 'svg'));
});

test('createElement and caller-provided icon definitions remain supported', () => {
    const { document, lucide } = environment();
    const icon = [['circle', { cx: '12', cy: '12', r: '3' }]];
    const svg = lucide.createElement(icon, { width: 32, class: 'custom' });
    assert.equal(svg.getAttribute('width'), '32');
    assert.equal(svg.children[0].getAttribute('r'), '3');
    document.appendChild(new Element('i', { 'data-lucide': 'custom' }));
    lucide.createIcons({ icons: { Custom: icon }, attrs: { class: 'extra' } });
    assert.equal(document.children[0].getAttribute('class'), 'lucide lucide-custom extra');
});

test('unknown icons are warned about without destroying the original node', () => {
    const { document, lucide, warnings } = environment();
    const original = document.appendChild(new Element('i', { 'data-lucide': 'not-a-real-icon' }));
    lucide.createIcons();
    assert.equal(document.children[0], original);
    assert.equal(warnings.length, 1);
});

test('icon regeneration rejects unaudited input without changing the shipped bundle', () => {
    const bundle = new URL('../static/js/lucide.min.js', import.meta.url);
    const before = readFileSync(bundle);
    const result = spawnSync(process.execPath, [
        fileURLToPath(new URL('../scripts/build-icons.mjs', import.meta.url)),
        fileURLToPath(new URL('../package.json', import.meta.url)),
    ], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected the original, audited Lucide/);
    assert.deepEqual(readFileSync(bundle), before);
});
