import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const android = path.join(root, 'android/app/src/main/assets');

async function manifest(directory, prefix = '') {
    const result = {};
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const filename = path.join(directory, entry.name);
        const relative = prefix + entry.name;
        if (entry.isDirectory()) Object.assign(result, await manifest(filename, relative + '/'));
        else result[relative] = createHash('sha256').update(await readFile(filename)).digest('hex');
    }
    return result;
}

test('Android snapshot matches the fresh web build byte for byte without fingerprint leftovers', async () => {
    const webFiles = await manifest(path.join(root, 'public'));
    const androidFiles = await manifest(android);

    assert.deepEqual(androidFiles, webFiles);
    assert.equal(Object.keys(androidFiles).filter(filename => /^css\/main\.min\..*\.css$/.test(filename)).length, 1);
});

test('Android packages the maintained static assets rather than independent copies', async () => {
    for (const filename of ['js/search.js', 'js/screenshot.js', 'js/lucide.min.js', 'robots.txt']) {
        assert.deepEqual(await readFile(path.join(android, filename)), await readFile(path.join(root, 'static', filename)));
    }
});
