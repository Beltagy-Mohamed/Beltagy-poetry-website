import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = await readFile(process.env.READER_SCRIPT || 'scripts/check-reader-features.mjs', 'utf8');
const waiter = source.match(/async function waitForDownload\(\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(waiter, 'Expected the actual reader-journey download waiter');

async function withDownloads(action) {
  const root = resolve(process.env.LOCALAPPDATA || '.', 'Temp/opencode');
  await mkdir(root, { recursive: true });
  const output = await mkdtemp(resolve(root, 'reader-download-proof-'));
  const downloadDirectory = await mkdtemp(resolve(output, 'downloads-'));
  await mkdir(resolve(output, 'downloads'));
  await writeFile(resolve(output, 'downloads', 'old.png'), Buffer.alloc(32, 1));
  let clock = 0;
  const wait = runInNewContext(`(${waiter})`, {
    output, downloadDirectory, readFile, readdir, resolve,
    delay: async () => {}, Date: { now: () => (clock += 20000) },
  });
  try {
    await action({ wait, downloadDirectory });
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}

test('an earlier run PNG cannot satisfy an action that produces no new download', async () => {
  await withDownloads(async ({ wait }) => {
    await assert.rejects(wait(), /did not produce a completed PNG download/,
      'An older invocation\'s PNG must never count as the current action\'s download');
  });
});

test('the waiter accepts the completed PNG from the current isolated directory', async () => {
  await withDownloads(async ({ wait, downloadDirectory }) => {
    const expected = Buffer.alloc(32, 2);
    await writeFile(resolve(downloadDirectory, 'new.png'), expected);
    assert.deepEqual(await wait(), expected);
  });
});

test('the initial-navigation request guard recognizes the self-hosted Fuse asset', () => {
  const pattern = source.match(/report\.requests\.some\(url => (\/[^\n]+\/)\.test\(url\)\)/)?.[1];
  assert.ok(pattern, 'Expected the actual initial-navigation request guard');
  const guard = runInNewContext(pattern);
  assert.equal(guard.test('http://127.0.0.1:8866/vendor/fuse-6.6.2/fuse.min.js'), true,
    'The optional-request assertion must detect the current same-origin Fuse URL');
});
