import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createHash } from 'node:crypto';

test('reader-triggered search and export do not depend on third-party CDN availability', () => {
  const template = readFileSync(process.env.OPTIONAL_TEMPLATE || 'layouts/_default/baseof.html', 'utf8');
  assert.match(template, /fuseScript:.*vendor\/fuse-6\.6\.2\/fuse\.min\.js.*absURL/, 'Search must retry against its own same-version asset, not an unreliable external CDN');
  assert.match(template, /captureScript:.*vendor\/html2canvas-1\.4\.1\/html2canvas\.min\.js.*absURL/, 'Export must use its own same-version asset on demand');
});

for (const [folder, name, digest, licenseDigest] of [
  ['fuse-6.6.2', 'fuse.min.js', 'c57339c3fa16b1d69d9a6b46749a8139ef8d4fc9bbfe48144ff897aa7d4222ec', 'cc807e3caa26cdee316bab2ff6fdb508a2f619b74959fe59e513ef6e61635ebe'],
  ['html2canvas-1.4.1', 'html2canvas.min.js', 'e87e550794322e574a1fda0c1549a3c70dae5a93d9113417a429016838eab8cb', '86200ce4e92d9a22c41c8647a55f7a5fddff304ff89b4d36ecc699ed8c123d2c']
]) {
  test(`${folder} retains the audited distribution and its complete license`, () => {
    const hash = name => createHash('sha256').update(readFileSync(`static/vendor/${folder}/${name}`, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
    assert.equal(hash(name), digest);
    assert.equal(hash('LICENSE'), licenseDigest);
  });
}
