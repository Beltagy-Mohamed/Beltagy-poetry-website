import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('JavaScript resource expressions retain the configured GitHub Pages project base URL', () => {
  const template = readFileSync(process.env.PROJECT_TEMPLATE || 'layouts/_default/baseof.html', 'utf8');
  for (const asset of [
    'index.json', 'js/search.js', 'js/screenshot.js',
    'vendor/fuse-6.6.2/fuse.min.js', 'vendor/html2canvas-1.4.1/html2canvas.min.js'
  ]) {
    const expression = template.match(new RegExp('\\{\\{\\s*`' + asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`[^}]+\\}\\}'))?.[0];
    assert.ok(expression, `Missing runtime resource expression for ${asset}`);
    assert.match(expression, /\|\s*absURL\b/, `${asset} must preserve the project prefix inside JavaScript, where HTML URL rewriting does not apply`);
  }
});
