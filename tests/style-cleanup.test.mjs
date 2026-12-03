import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const readSource = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const partialCall = '{{ partial "prose-styles.html" . }}';
const expectedStyle = `<style>
                    .prose hr {
                        display: none !important;
                    }

                    .prose p {
                        margin-bottom: 1.5rem !important;
                    }

                    .prose blockquote {
                        border-right: 3px solid var(--gold-antique) !important;
                        border-left: none !important;
                        padding-right: 1.5rem !important;
                        padding-left: 0 !important;
                        margin: 1.5rem 0 !important;
                        font-style: normal !important;
                        opacity: 0.95;
                    }

                    .prose * {
                        color: var(--text-offwhite) !important;
                    }
                </style>`;

for (const section of ['quotes', 'thoughts']) {
    test(`${section} keeps the original prose declarations and cascade order`, () => {
        const source = readSource(`layouts/${section}/single.html`);
        const expanded = source.includes(partialCall)
            ? source.replace(partialCall, readSource('layouts/partials/prose-styles.html'))
            : source;
        const styles = [...expanded.matchAll(/<style>[\s\S]*?<\/style>/g)].map(([style]) => style);

        assert.deepEqual(styles, [expectedStyle]);
        assert.match(expanded, /class="prose prose-2xl[^>]*>\s*<style>[\s\S]*?<\/style>\s*{{ \.Content }}/);
    });
}

test('quote and thought templates share one prose style definition in place', () => {
    for (const section of ['quotes', 'thoughts']) {
        const source = readSource(`layouts/${section}/single.html`);

        assert.equal(source.split(partialCall).length - 1, 1, `${section} must include the shared prose styles exactly once`);
        assert.doesNotMatch(source, /<style>/);
        assert.match(source, /class="prose prose-2xl[^>]*>\s*{{ partial "prose-styles\.html" \. }}\s*{{ \.Content }}/);
    }

    assert.equal(readSource('layouts/partials/prose-styles.html'), expectedStyle);
});

test('intentional hidden dividers, action inheritance, animations and font stacks remain intact', () => {
    const css = readSource('assets/css/main.css');

    assert.match(css, /\.section-divider\s*{ display: none; }/);
    assert.match(css, /\.card-action-like\s*{\s*@apply card-action-btn;/);
    assert.match(css, /@keyframes orb-float\s*{/);
    assert.match(css, /font-family: 'UKIJ Diwani', 'Aref Ruqaa Ink', 'Amiri', serif;/);
    assert.match(css, /font-family: 'IBM Plex Sans Arabic', 'Amiri', sans-serif;/);
    assert.match(css, /@media \(min-width: 768px\)\s*{\s*\.quote-card-large, \.thought-card-large\s*{\s*padding: 3\.5rem;/);
});
