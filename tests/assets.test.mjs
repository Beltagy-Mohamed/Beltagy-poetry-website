import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateAssets } from '../scripts/validate-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const verification = path.join(root, '.verification');
await mkdir(verification, { recursive: true });
const base = 'https://beltagy-mohamed.github.io/Beltagy-poetry-website/';

async function fixture(html, run, index = []) {
    const directory = await mkdtemp(path.join(verification, 'asset-test-'));
    try {
        await mkdir(path.join(directory, 'css'));
        await mkdir(path.join(directory, 'js'));
        await writeFile(path.join(directory, 'index.html'), html);
        await writeFile(path.join(directory, 'index.json'), JSON.stringify(index));
        await writeFile(path.join(directory, 'css/main.css'), 'body {}');
        await writeFile(path.join(directory, 'js/main.js'), '');
        await run(directory);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test('accepts relative and canonical subpath assets without requiring external CDNs', async () => {
    await fixture(`<link rel="stylesheet" href="./css/main.css"><script src="${base}js/main.js"></script><script src="https://cdn.example.test/library.js"></script>`, async directory => {
        assert.deepEqual(await validateAssets(directory), { pages: 1, references: 2, searchEntries: 0 });
    });
});

test('rejects the duplicated deployment prefix from the committed Android snapshot', async () => {
    await fixture('<link rel=stylesheet href=./Beltagy-poetry-website/css/main.css>', async directory => {
        await assert.rejects(validateAssets(directory), /1 broken local references:[\s\S]*missing/);
    });
});

test('rejects search configuration that loses the GitHub Pages subpath', async () => {
    await fixture('<script>window.searchIndexUrl="/index.json"</script>', async directory => {
        await assert.rejects(validateAssets(directory), /outside site prefix: \/index.json/);
    });
});

test('checks local scripts rather than accepting a nonexistent feature handler', async () => {
    await fixture('<script src="./js/missing.js"></script>', async directory => {
        await assert.rejects(validateAssets(directory), /missing \.\/js\/missing.js/);
    });
});

test('resolves encoded Arabic search destinations to literal bundled directories', async () => {
    const entry = { permalink: base + 'poetry/' + encodeURIComponent('قصيدة') + '/?q=1#verse' };
    await fixture('', async directory => {
        await mkdir(path.join(directory, 'poetry/قصيدة'), { recursive: true });
        await writeFile(path.join(directory, 'poetry/قصيدة/index.html'), '<h1>قصيدة</h1>');
        assert.deepEqual(await validateAssets(directory), { pages: 2, references: 1, searchEntries: 1 });
    }, [entry]);
});

test('rejects local references escaping the canonical site prefix', async () => {
    await fixture('<script src="../private.js"></script>', async directory => {
        await assert.rejects(validateAssets(directory), /outside site prefix/);
    });
});

test('both Android build routes invoke the same source-generation task', async () => {
    const gradle = await readFile(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
    const workflow = await readFile(path.join(root, '.github/workflows/android.yml'), 'utf8');
    assert.match(gradle, /commandLine\("node", "scripts\/build-android.mjs"\)/);
    assert.match(gradle, /tasks.named\("preBuild"\)\s*\{\s*dependsOn\(generateHugoAssets\)/);
    assert.match(workflow, /run: \.\/android\/gradlew assembleDebug/);
    assert.doesNotMatch(workflow, /cp -r public/);
});
