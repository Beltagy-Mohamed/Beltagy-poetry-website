import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

test('Hugo font links retain exactly one project prefix on home and nested pages', async () => {
  const source = await readFile(process.env.FONT_TEMPLATE || 'layouts/_default/baseof.html', 'utf8');
  const fontBlock = source.match(/{{ \$fontStyle :=[^\n]+\n\s*<link[^\n]+/);
  assert.ok(fontBlock, 'Exercise the actual production font head block');
  const temporaryRoot = process.platform === 'win32' ? join(tmpdir(), 'opencode') : tmpdir();
  const root = await mkdtemp(join(temporaryRoot, 'literary-font-build-'));
  const put = async (path, text) => {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  };
  try {
    await put('hugo.toml', 'canonifyURLs = true\nrelativeURLs = true\ndisableKinds = ["taxonomy", "term", "RSS", "sitemap"]\n');
    const template = `<html><head>${fontBlock[0]}</head><body>{{ .Content }}</body></html>`;
    await put('layouts/index.html', template);
    await put('layouts/_default/single.html', template);
    await put('content/_index.md', '---\ntitle: Home\n---\nHome');
    await put('content/poetry/a-poem.md', '---\ntitle: Poem\n---\nPoem');
    await put('assets/css/fonts.css', '@font-face {font-family: Fixture;src:url(../fonts/fixture.woff2);font-display:swap}');
    await put('static/fonts/fixture.woff2', 'URL resolution fixture, not a browser font');
    for (const [index, prefix] of ['/', '/Beltagy-poetry-website/'].entries()) {
      const destination = join(root, `public-${index}`);
      const result = spawnSync(process.platform === 'win32' ? 'hugo.exe' : 'hugo', [
        '--source', root, '--destination', destination, '--baseURL', `https://example.test${prefix}`, '--minify'
      ], { encoding: 'utf8', timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      for (const route of ['', 'poetry/a-poem/']) {
        const html = await readFile(join(destination, route, 'index.html'), 'utf8');
        const href = html.match(/<link\s+rel=(?:"stylesheet"|stylesheet)\s+href=(?:"([^"]+)"|([^\s>]+))/);
        assert.ok(href, 'Generated page must contain the real fingerprinted font link');
        const stylesheet = new URL(href[1] || href[2], `https://example.test${prefix}${route}`);
        assert.equal(stylesheet.origin, 'https://example.test');
        assert.match(stylesheet.pathname, new RegExp(`^${prefix}css/fonts\\.min\\.[a-f0-9]+\\.css$`), `Font stylesheet URL on ${prefix}${route}`);
        const css = await readFile(join(destination, stylesheet.pathname.slice(prefix.length)), 'utf8');
        const font = new URL(css.match(/url\(([^)]+)\)/)[1], stylesheet);
        assert.equal(font.pathname, `${prefix}fonts/fixture.woff2`);
        assert.equal(await readFile(join(destination, font.pathname.slice(prefix.length)), 'utf8'), 'URL resolution fixture, not a browser font');
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
