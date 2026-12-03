import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/build-icons.mjs <original-lucide-v1.16.0-bundle> [output]');
const source = readFileSync(input, 'utf8').replace(/\r\n/g, '\n');
const expectedHash = '187a756625c5ce7499c207d1b0d1cf4e1ab95e3f666c7e0cd0fafc3e6842d040';
if (createHash('sha256').update(source).digest('hex') !== expectedHash) {
    throw new Error('Expected the original, audited Lucide v1.16.0 bundle; output was not changed');
}

function referencedNames() {
    const names = new Set();
    for (const folder of ['layouts', 'assets/js', 'static/js']) {
        for (const entry of readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })) {
            if (!entry.isFile() || !/\.(html|js)$/.test(entry.name) || entry.name === 'lucide.min.js') continue;
            const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
            for (const match of text.matchAll(/data-lucide=["']([a-z][a-z0-9-]*)["']/g)) names.add(match[1]);
        }
    }
    return [...names].sort();
}

const context = {};
vm.runInNewContext(source, context, { timeout: 1000 });
const icons = Object.fromEntries(referencedNames().map((name) => {
    const key = name.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
    const definition = context.lucide.icons[key];
    if (!definition) throw new Error(`Missing upstream icon: ${name}`);
    return [key, definition];
}));
const marker = source.indexOf(',Fa=[');
if (marker < 0) throw new Error('Unexpected upstream renderer structure; output was not changed');

// Keep the original renderer, SVG defaults and geometry; omit only unused catalog entries.
const renderer = source.slice(0, marker).replace(
    'See the LICENSE file in the root directory of this source tree.',
    'See LUCIDE-LICENSE.txt beside this bundle.',
);
const output = `${renderer};const xu=${JSON.stringify(icons)};`
    + `const aA=${context.lucide.createIcons.toString()};`
    + 'Object.assign(a,xu,{createElement:Pa,createIcons:aA,icons:xu});}));\n';
writeFileSync(process.argv[3] ?? path.join(root, 'static/js/lucide.min.js'), output);
console.log(`Lucide: ${Object.keys(icons).length} icons, ${Buffer.byteLength(output)} bytes`);
