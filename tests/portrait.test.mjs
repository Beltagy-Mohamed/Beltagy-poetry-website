import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const portrait = readFileSync(process.env.PORTRAIT_PATH ?? new URL('../static/images/beltagy.png', import.meta.url));

test('the homepage portrait stays within its 700 KiB transfer budget', () => {
    assert.ok(portrait.length <= 700 * 1024, 'Do not ship the unoptimized 852779-byte homepage portrait');
});

test('portrait optimization preserves its PNG dimensions, depth and alpha channel', () => {
    assert.deepEqual(portrait.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.equal(portrait.toString('ascii', 12, 16), 'IHDR');
    assert.equal(portrait.readUInt32BE(16), 921);
    assert.equal(portrait.readUInt32BE(20), 1024);
    assert.equal(portrait[24], 8);
    assert.equal(portrait[25], 6);
});
