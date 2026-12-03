import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const readSource = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readBytes = path => readFileSync(new URL(`../${path}`, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const homepage = readSource('layouts/index.html');
const template = readSource('layouts/_default/baseof.html');
const hero = homepage.match(/<section\b[\s\S]*?<\/section>/)?.[0] || '';
const manifest = JSON.parse(readSource('static/images/optimized-manifest.json'));
const KiB = 1024;

const budgets = {
    'images/desert-bg-1024.avif': 200 * KiB,
    'images/desert-bg-640.avif': 100 * KiB,
    'images/desert-bg-1024.webp': 350 * KiB,
    'images/desert-bg-640.webp': 160 * KiB,
    'images/beltagy-avatar-48.webp': 20 * KiB,
    'images/beltagy-avatar-56.webp': 20 * KiB,
    'images/beltagy-avatar-96.webp': 20 * KiB,
    'images/beltagy-avatar-112.webp': 20 * KiB,
    'images/beltagy-avatar-112.png': 45 * KiB,
    'images/logo-nav-46.webp': 10 * KiB,
    'images/logo-nav-92.webp': 10 * KiB,
    'images/logo-nav-92.png': 20 * KiB,
    'images/favicon-32.png': 4 * KiB,
    'images/favicon-48.png': 6 * KiB,
    'images/apple-touch-icon-180.png': 30 * KiB
};

function pngSize(bytes) {
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('hero serves responsive AVIF/WebP with the exact PNG as fallback', () => {
    assert.doesNotMatch(hero, /background-image:\s*url\('?\{\{ `images\/desert_bg\.png`/, 'the hero must not fetch the 815 KB PNG as a CSS background');
    assert.match(hero, /<picture>/);
    assert.match(hero, /<source[^>]+type="image\/avif"[^>]+desert-bg-640\.avif[^>]+640w[^>]+desert-bg-1024\.avif[^>]+1024w/);
    assert.match(hero, /<source[^>]+type="image\/webp"[^>]+desert-bg-640\.webp[^>]+640w[^>]+desert-bg-1024\.webp[^>]+1024w/);
    assert.match(hero, /sizes="100vw"/);
    assert.match(hero, /<img[^>]+images\/desert_bg\.png[^>]+alt=""[^>]+aria-hidden="true"/);
    assert.match(hero, /<img[^>]+width="1024"[^>]+height="1024"|<img[^>]+height="1024"[^>]+width="1024"/);
    assert.match(hero, /fetchpriority="high"/);
    assert.doesNotMatch(hero, /loading="lazy"/, 'the LCP background must load eagerly');
    assert.match(hero, /object-cover/);
    assert.ok(hero.includes('class="absolute inset-0 dark:hidden" style="background: linear-gradient(180deg, rgba(253,248,240,0.25) 0%, rgba(245,237,224,0.45) 50%, rgba(237,227,208,0.75) 100%);"'));
    assert.ok(hero.includes('class="absolute inset-0 hidden dark:block" style="background: linear-gradient(180deg, rgba(26,13,22,0.3) 0%, rgba(26,13,22,0.5) 50%, rgba(26,13,22,0.85) 100%);"'));
    assert.match(hero, /<svg viewBox="0 0 1200 120"/);
});

test('the desert hero is preloaded on the homepage only and only as AVIF', () => {
    assert.match(template, /\{\{ if \.IsHome \}\}[\s\S]{0,600}rel="preload"[\s\S]{0,400}type="image\/avif"[\s\S]{0,400}imagesrcset="[^"]*desert-bg-640\.avif[^"]*640w[^"]*desert-bg-1024\.avif[^"]*1024w"[\s\S]{0,200}imagesizes="100vw"/);
    const preloads = template.match(/<link[^>]+rel="preload"[^>]*>/g) || [];
    assert.equal(preloads.length, 1, 'no additional blanket preloads');
    assert.doesNotMatch(preloads[0], /\.webp|beltagy|logo/);
});

test('the portrait uses a display-sized srcset, keeps its crop contract and its width/height', () => {
    const markup = homepage.match(/<img[^>]+welcome-avatar-img[^>]*>/)?.[0] || '';
    assert.ok(markup, 'the portrait img must remain');
    assert.match(markup, /class="welcome-avatar-img"/);
    assert.match(markup, /sizes="\(max-width: 640px\) 48px, 56px"/);
    for (const width of [48, 56, 96, 112]) assert.match(markup, new RegExp(`images/beltagy-avatar-${width}\\.webp ${width}w`));
    assert.match(markup, /width="56"/);
    assert.match(markup, /height="56"/);
    assert.match(markup, /src="\{\{ `images\/beltagy-avatar-112\.png` \| relURL \}\}"/, 'PNG fallback must be the small derivative, not the 653 KB original');
    const crop = manifest.sources['images/beltagy.png'];
    assert.deepEqual(crop.crop, [0, 0, 921, 921], 'top-aligned square crop must match object-position: center top');
});

test('navbar logo and icons use small derivatives while og:image keeps the original', () => {
    const navbar = template.match(/<!-- Logo \(Always Visible\) -->[\s\S]*?<\/a>/)?.[0] || '';
    assert.match(navbar, /images\/logo-nav-46\.webp/);
    assert.match(navbar, /images\/logo-nav-92\.webp/);
    assert.match(navbar, /images\/logo-nav-92\.png/);
    assert.doesNotMatch(navbar, /images\/logo\.png/, 'the navbar must not request the 100 KB metadata logo');
    assert.match(template, /<link rel="icon"[^>]+sizes="32x32"[^>]+favicon-32\.png/);
    assert.match(template, /<link rel="icon"[^>]+sizes="48x48"[^>]+favicon-48\.png/);
    assert.match(template, /<link rel="apple-touch-icon"[^>]+sizes="180x180"[^>]+apple-touch-icon-180\.png/);
    assert.match(template, /<meta property="og:image" content="\{\{ `images\/logo\.png` \| absURL \}\}">/);
});

test('every derivative exists, is within budget and matches its manifest hash', () => {
    for (const [path, budget] of Object.entries(budgets)) {
        const bytes = readBytes(`static/${path}`);
        assert.ok(bytes.length <= budget, `${path} is ${bytes.length} B, budget ${budget} B`);
        assert.equal(sha256(bytes), manifest.outputs[path].sha256, `${path} hash must match the manifest`);
    }
    for (const path of ['images/desert-bg-1024.avif', 'images/desert-bg-640.avif']) {
        assert.equal(readBytes(`static/${path}`).toString('ascii', 4, 8), 'ftyp', 'AVIF container signature');
        assert.match(readBytes(`static/${path}`).toString('ascii', 8, 40), /avif|avis/);
    }
    for (const path of Object.keys(budgets).filter(path => path.endsWith('.webp'))) {
        const bytes = readBytes(`static/${path}`);
        assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
        assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    }
    assert.deepEqual(pngSize(readBytes('static/images/beltagy-avatar-112.png')), { width: 112, height: 112 });
    assert.deepEqual(pngSize(readBytes('static/images/logo-nav-92.png')), { width: 92, height: 92 });
    assert.deepEqual(pngSize(readBytes('static/images/favicon-32.png')), { width: 32, height: 32 });
    assert.deepEqual(pngSize(readBytes('static/images/favicon-48.png')), { width: 48, height: 48 });
    assert.deepEqual(pngSize(readBytes('static/images/apple-touch-icon-180.png')), { width: 180, height: 180 });
});

test('original images remain byte-identical and the manifest records their provenance', () => {
    const pinned = {
        'images/desert_bg.png': '9c6f097b253a716533cc0c650face6fdee74f090c12c825ac315d2164fb69334',
        'images/beltagy.png': '017c1842256681640c5b48cd3ae9bac55c5b705161a00b3e21171474795c3a98',
        'images/logo.png': 'a3801a9131d63bde3cb820d9aca6a4706aa9e6ee1f207af4459d410042e4763e'
    };
    for (const [path, expected] of Object.entries(pinned)) {
        const bytes = readBytes(`static/${path}`);
        assert.equal(sha256(bytes), expected, `${path} must stay byte-identical`);
        assert.equal(manifest.sources[path].sha256, expected, `${path} manifest provenance must match`);
    }
    assert.equal(manifest.encoder.pillow, '12.1.1');
    assert.ok(['avif', 'webp', 'png'].every(format => manifest.formats.includes(format)));
});

test('the default mobile critical-path image bytes stay under 400 KiB', () => {
    const critical = ['images/desert-bg-640.avif', 'images/beltagy-avatar-96.webp', 'images/logo-nav-92.png'];
    const total = critical.reduce((sum, path) => sum + readBytes(`static/${path}`).length, 0);
    assert.ok(total <= 400 * KiB, `critical image bytes ${total}`);
    assert.ok(existsSync(new URL('../static/images/optimized-manifest.json', import.meta.url)));
});
