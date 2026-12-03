import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import test from 'node:test';

const templatePath = process.env.FONT_TEMPLATE || 'layouts/_default/baseof.html';
const fontRoot = 'static/fonts';
const expectedFaces = {
  Amiri: ['italic:400', 'normal:400', 'normal:700'],
  'Aref Ruqaa Ink': ['normal:400', 'normal:700'],
  'IBM Plex Sans Arabic': ['normal:300', 'normal:400', 'normal:600', 'normal:700'],
  Poppins: ['normal:300', 'normal:400', 'normal:600', 'normal:700'],
  'Reem Kufi': ['normal:400', 'normal:500', 'normal:700'],
  'Scheherazade New': ['normal:400', 'normal:500', 'normal:700']
};
const expectedSubsets = {
  Amiri: ['arabic', 'latin-ext', 'latin'],
  'Aref Ruqaa Ink': ['arabic', 'latin-ext', 'latin'],
  'IBM Plex Sans Arabic': ['arabic', 'cyrillic-ext', 'latin-ext', 'latin'],
  Poppins: ['devanagari', 'latin-ext', 'latin'],
  'Reem Kufi': ['arabic', 'vietnamese', 'latin-ext', 'latin'],
  'Scheherazade New': ['arabic', 'latin-ext', 'latin']
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function requiredFile(path) {
  assert.ok(existsSync(path), `Local font delivery requires ${path}`);
  return readFileSync(path);
}

function fontManifest() {
  return JSON.parse(requiredFile(`${fontRoot}/manifest.json`));
}

function parseFaces(css) {
  return [...css.matchAll(/\/\* ([\w-]+) \*\/\s*@font-face\s*\{([^}]+)\}/g)].map(([, subset, block]) => {
    const property = name => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1];
    return {
      subset,
      family: property('font-family')?.replace(/^'|'$/g, ''),
      style: property('font-style'),
      weight: property('font-weight'),
      display: property('font-display'),
      src: property('src'),
      unicodeRange: property('unicode-range')
    };
  });
}

test('the head loads fingerprinted local font CSS without third-party font connections', () => {
  const template = requiredFile(templatePath).toString();
  assert.doesNotMatch(template, /(?:fonts\.googleapis\.com|fonts\.gstatic\.com)/, 'Reading must not wait for a Google Fonts origin');
  assert.match(template, /\$fontStyle\s*:=\s*resources\.Get "css\/fonts\.css"\s*\|\s*minify\s*\|\s*fingerprint/);
  assert.match(template, /<link rel="stylesheet" href="{{ \$fontStyle\.Permalink }}">/);
  assert.doesNotMatch(template, /<link\b[^>]*\bas=["']font["'][^>]*>/i, 'Fonts must be demand-loaded, not blanket-preloaded');
});

test('font delivery preserves the exact supplied matching and subset contracts', () => {
  const css = requiredFile('assets/css/fonts.css').toString();
  const faces = parseFaces(css);
  assert.equal(faces.length, 64, 'Keep every original provider subset for the 19 supplied faces');
  assert.deepEqual([...new Set(faces.map(face => face.family))].sort(), Object.keys(expectedFaces).sort());
  for (const [family, contracts] of Object.entries(expectedFaces)) {
    const supplied = faces.filter(face => face.family === family);
    assert.deepEqual([...new Set(supplied.map(face => `${face.style}:${face.weight}`))].sort(), contracts);
    for (const contract of contracts) {
      assert.deepEqual(supplied.filter(face => `${face.style}:${face.weight}` === contract).map(face => face.subset), expectedSubsets[family]);
    }
  }
  for (const face of faces) {
    assert.equal(face.display, 'swap');
    assert.match(face.src, /^url\(\.\.\/fonts\/[a-z]+\/[\w-]+\.woff2\) format\('woff2'\)$/);
    assert.match(face.unicodeRange, /^U\+[0-9A-F?,-]+(?:, U\+[0-9A-F?,-]+)*$/);
  }
  assert.doesNotMatch(css, /@import|https?:|local\(|font-synthesis/i);
});

test('local declarations preserve official provider CSS byte-for-byte except font URLs', () => {
  const manifest = fontManifest();
  const provider = requiredFile(`${fontRoot}/${manifest.provider.path}`);
  assert.equal(sha256(provider), '0d75325dc2d56d86f351812553789c3376fc911db843a47354f293f0ae111b97');
  assert.equal(manifest.provider.sha256, sha256(provider));
  assert.match(manifest.provider.url, /^https:\/\/fonts\.googleapis\.com\/css2\?/);
  const sourceAssets = new Map(manifest.assets.map(asset => [asset.url, asset]));
  const localized = provider.toString().replace(/url\((https:[^)]+)\)/g, (_, url) => {
    assert.ok(sourceAssets.has(url), `Missing original subset: ${url}`);
    return `url(../fonts/${sourceAssets.get(url).path})`;
  });
  assert.equal(requiredFile('assets/css/fonts.css').toString(), localized);
});

test('all shipped WOFF2 binaries are intact official subsets without duplicate bytes', () => {
  const manifest = fontManifest();
  assert.equal(manifest.assets.length, 56);
  const digests = new Set();
  const paths = new Set();
  for (const asset of manifest.assets) {
    assert.match(asset.url, /^https:\/\/fonts\.gstatic\.com\/s\/[a-z]+\/v\d+\/[\w-]+\.woff2$/);
    assert.match(asset.path, /^[a-z]+\/[\w-]+\.woff2$/);
    const bytes = requiredFile(`${fontRoot}/${asset.path}`);
    assert.equal(bytes.subarray(0, 4).toString(), 'wOF2', asset.path);
    assert.equal(bytes.readUInt32BE(8), bytes.length, `WOFF2 declared length: ${asset.path}`);
    assert.equal(bytes.readUInt16BE(14), 0, 'WOFF2 reserved header must be zero');
    assert.ok(bytes.readUInt16BE(12) > 0, 'A real font has tables');
    assert.ok([0x00010000, 0x4f54544f].includes(bytes.readUInt32BE(4)), 'Retain a supported TrueType/OpenType sfnt flavor');
    assert.ok(bytes.readUInt32BE(16) >= 12 + 16 * bytes.readUInt16BE(12), 'Valid expanded sfnt length');
    assert.ok(bytes.readUInt32BE(20) > 0 && bytes.readUInt32BE(20) < bytes.length, 'Valid compressed payload length');
    assert.equal(bytes.length, asset.bytes);
    assert.equal(sha256(bytes), asset.sha256, `Official asset integrity: ${asset.path}`);
    assert.ok(!digests.has(asset.sha256), `Do not ship duplicate bytes: ${asset.path}`);
    assert.ok(!paths.has(asset.path), `Do not duplicate manifest assets: ${asset.path}`);
    digests.add(asset.sha256);
    paths.add(asset.path);
  }
  const shipped = readdirSync(fontRoot, { recursive: true }).filter(path => path.endsWith('.woff2')).map(path => path.replaceAll('\\', '/')).sort();
  assert.deepEqual(shipped, [...paths].sort(), 'No unreferenced font files or unlisted binaries');
  const references = new Set([...requiredFile('assets/css/fonts.css').toString().matchAll(/url\(\.\.\/fonts\/([^)]+)\)/g)].map(match => match[1]));
  assert.deepEqual([...references].sort(), [...paths].sort(), 'Every binary is demand-addressable from CSS');
});

test('all six families retain complete upstream license notices and hash provenance', () => {
  const manifest = fontManifest();
  assert.deepEqual(manifest.licenses.map(license => license.family).sort(), Object.keys(expectedFaces).sort());
  for (const license of manifest.licenses) {
    assert.match(license.url, /^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/[\da-f]{40}\/ofl\/[a-z]+\/OFL\.txt$/);
    assert.match(license.path, /^[a-z]+\/OFL\.txt$/);
    assert.equal(license.path, `${license.family.toLowerCase().replaceAll(' ', '')}/OFL.txt`);
    assert.equal(license.url, `https://raw.githubusercontent.com/google/fonts/${manifest.upstreamRevision}/ofl/${license.path}`);
    const bytes = requiredFile(join(fontRoot, license.path));
    assert.equal(sha256(bytes), license.sha256);
    const text = bytes.toString();
    assert.match(text, /Copyright/i);
    for (const notice of ['SIL OPEN FONT LICENSE Version 1.1', 'PREAMBLE', 'DEFINITIONS', 'PERMISSION & CONDITIONS', 'TERMINATION', 'DISCLAIMER']) {
      assert.ok(text.includes(notice), `${license.family}: complete ${notice} section`);
    }
    assert.match(text, /OTHER DEALINGS IN THE FONT SOFTWARE\./);
  }
  for (const asset of manifest.assets) {
    const expectedLicense = `${new URL(asset.url).pathname.split('/')[2]}/OFL.txt`;
    assert.equal(asset.license, expectedLicense, `Attribute the correct family license: ${asset.path}`);
    assert.ok(manifest.licenses.some(license => license.path === expectedLicense));
  }
});

test('font URLs resolve on origin under root or a project prefix regardless of reader route', () => {
  const css = requiredFile('assets/css/fonts.css').toString();
  const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map(match => match[1]);
  assert.equal(urls.length, 64);
  for (const relative of new Set(urls)) {
    assert.ok(existsSync(posix.join('static/fonts', relative.slice('../fonts/'.length))));
  }
  for (const prefix of ['/', '/Beltagy-poetry-website/']) {
    for (const route of ['', 'poetry/a-poem/', 'quotes/a-quote/', 'thoughts/a-thought/']) {
      const page = new URL(`${prefix}${route}`, 'https://example.test');
      const stylesheet = new URL(`${prefix}css/fonts.min.0123456789abcdef.css`, page);
      for (const relative of urls) {
        const font = new URL(relative, stylesheet);
        assert.equal(font.origin, page.origin);
        assert.equal(font.pathname, `${prefix}fonts/${relative.slice('../fonts/'.length)}`);
      }
    }
  }
});
