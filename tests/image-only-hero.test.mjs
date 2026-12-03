import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const readSource = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const homepage = readSource('layouts/index.html');
const mainSource = readSource('assets/js/main.js');
const hero = homepage.match(/<section\b[\s\S]*?<\/section>/)?.[0] || '';

const VIDEO_PATTERN = /<\/?video\b|assets\.mixkit\.co|\.mp4\b|type=["']?video\//i;

test('homepage has no background video element or video source URL', () => {
    assert.match('<video autoplay src="/x.mp4"></video>', VIDEO_PATTERN, 'the detector must still catch a video regression');
    assert.doesNotMatch(homepage, VIDEO_PATTERN,
        'the homepage must not create or request a background video');
});

test('hero preserves the existing desert image bytes, overlays and divider', () => {
    const image = readFileSync(new URL('../static/images/desert_bg.png', import.meta.url));

    assert.equal(createHash('sha256').update(image).digest('hex'),
        '9c6f097b253a716533cc0c650face6fdee74f090c12c825ac315d2164fb69334');
    assert.match(hero, /<picture>[\s\S]*?desert-bg-640\.avif[\s\S]{0,40}?640w[\s\S]*?desert-bg-1024\.avif[\s\S]{0,40}?1024w[\s\S]*?desert-bg-640\.webp[\s\S]{0,40}?640w[\s\S]*?desert-bg-1024\.webp[\s\S]{0,40}?1024w[\s\S]*?<\/picture>/,
        'hero must offer AVIF then WebP responsive sources');
    assert.match(hero, /<img src="\{\{ `images\/desert_bg\.png` \| relURL \}\}" alt="" aria-hidden="true"\s+width="1024" height="1024" fetchpriority="high" decoding="async"\s+class="absolute inset-0 w-full h-full object-cover">/,
        'hero must keep the original PNG as a sized, eager fallback');
    assert.ok(!hero.includes('background-image: url('), 'the hero must not request the oversized PNG via CSS');
    assert.ok(hero.includes('class="absolute inset-0 dark:hidden" style="background: linear-gradient(180deg, rgba(253,248,240,0.25) 0%, rgba(245,237,224,0.45) 50%, rgba(237,227,208,0.75) 100%);"'));
    assert.ok(hero.includes('class="absolute inset-0 hidden dark:block" style="background: linear-gradient(180deg, rgba(26,13,22,0.3) 0%, rgba(26,13,22,0.5) 50%, rgba(26,13,22,0.85) 100%);"'));
    assert.match(hero, /<svg viewBox="0 0 1200 120"/);
});

test('homepage exposes a stable hero marker independent of removed video hooks', () => {
    assert.match(hero, /<section\b[^>]*\bdata-home-hero(?:\s|>)/);
    assert.doesNotMatch(mainSource, /hero-bg-(?:animate|video)/);
});

test('removed video animation has no orphaned CSS', () => {
    assert.doesNotMatch(readSource('assets/css/main.css'), /hero-bg-animate|kenBurns/);
});

function navbarEnvironment(hasHero, initialScrollY = 0) {
    const makeElement = () => {
        const classes = new Set();
        return { classList: {
            add: name => classes.add(name),
            remove: name => classes.delete(name),
            contains: name => classes.has(name)
        } };
    };
    const navbar = makeElement();
    const wrapper = makeElement();
    const readyCallbacks = [];
    const listeners = new Map();
    const window = {
        scrollY: initialScrollY,
        addEventListener: (name, callback) => listeners.set(name, callback)
    };
    const document = {
        addEventListener: (name, callback) => {
            if (name === 'DOMContentLoaded') readyCallbacks.push(callback);
        },
        getElementById: id => ({ 'main-nav': navbar, 'floating-nav': wrapper })[id] || null,
        querySelector: selector => selector === '[data-home-hero]' && hasHero ? {} : null,
        querySelectorAll: () => []
    };

    vm.runInNewContext(mainSource, { document, window, setTimeout() {} });
    readyCallbacks.forEach(callback => callback());
    return { navbar, wrapper, scrollTo(y) {
        window.scrollY = y;
        listeners.get('scroll')();
    } };
}

test('image-only homepage navbar stays transparent at top and preserves scroll hiding', () => {
    const env = navbarEnvironment(true);

    assert.equal(env.navbar.classList.contains('nav-scrolled'), false, 'home starts transparent without video');
    env.scrollTo(40);
    assert.equal(env.navbar.classList.contains('nav-scrolled'), false);
    env.scrollTo(41);
    assert.equal(env.navbar.classList.contains('nav-scrolled'), true);
    env.scrollTo(120);
    assert.equal(env.wrapper.classList.contains('nav-hidden'), true);
    env.scrollTo(110);
    assert.equal(env.wrapper.classList.contains('nav-hidden'), false);
    env.scrollTo(0);
    assert.equal(env.navbar.classList.contains('nav-scrolled'), false);
});

test('open menu keeps homepage navbar visible while scrolling down', () => {
    const env = navbarEnvironment(true);
    env.wrapper.classList.add('menu-open');

    env.scrollTo(150);

    assert.equal(env.wrapper.classList.contains('nav-hidden'), false);
    assert.equal(env.navbar.classList.contains('nav-scrolled'), true);
});

test('non-home navbar stays opaque and restored home scroll starts opaque', () => {
    const innerPage = navbarEnvironment(false);
    const restoredHome = navbarEnvironment(true, 150);

    innerPage.scrollTo(120);
    innerPage.scrollTo(0);

    assert.equal(innerPage.navbar.classList.contains('nav-scrolled'), true);
    assert.equal(innerPage.wrapper.classList.contains('nav-hidden'), false);
    assert.equal(restoredHome.navbar.classList.contains('nav-scrolled'), true);
});
