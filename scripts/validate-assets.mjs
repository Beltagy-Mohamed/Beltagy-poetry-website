import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const siteUrl = new URL('https://beltagy-mohamed.github.io/Beltagy-poetry-website/');

async function* filesIn(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) yield* filesIn(filename);
        else yield filename;
    }
}

/** Validate local stylesheet/script references and search destinations; reject missing or escaped paths. */
export async function validateAssets(directory) {
    const root = path.resolve(directory);
    let pages = 0;
    let references = 0;
    const failures = [];
    async function check(reference, pageUrl, source) {
        const url = new URL(reference.replaceAll('&amp;', '&'), pageUrl);
        if (url.origin !== siteUrl.origin) return;
        references++;
        if (!url.pathname.startsWith(siteUrl.pathname)) {
            failures.push(`${source}: outside site prefix: ${reference}`);
            return;
        }
        let relative = decodeURIComponent(url.pathname.slice(siteUrl.pathname.length));
        if (!relative || relative.endsWith('/')) relative += 'index.html';
        const target = path.resolve(root, relative);
        if (!target.startsWith(root + path.sep)) {
            failures.push(`${source}: outside asset root: ${reference}`);
            return;
        }
        try { await access(target); }
        catch { failures.push(`${source}: missing ${reference}`); }
    }
    for await (const filename of filesIn(root)) {
        if (!filename.endsWith('.html')) continue;
        pages++;
        const relative = path.relative(root, filename).split(path.sep).join('/');
        const pageUrl = new URL(relative, siteUrl);
        const html = await readFile(filename, 'utf8');
        const searchUrl = html.match(/window\.searchIndexUrl\s*=\s*"([^"]+)"/);
        if (searchUrl) await check(searchUrl[1], pageUrl, relative + ' search config');
        for (const match of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
            const tag = match[0];
            if (tag.startsWith('<link') && !/\brel=["']?stylesheet\b/i.test(tag)) continue;
            const source = tag.match(/\b(?:src|href)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
            if (source) await check(source[1] ?? source[2] ?? source[3], pageUrl, relative);
        }
    }
    const index = JSON.parse(await readFile(path.join(root, 'index.json'), 'utf8'));
    for (const entry of index) await check(entry.permalink, siteUrl, 'index.json');
    if (failures.length) throw new Error(`${failures.length} broken local references:\n${failures.slice(0, 15).join('\n')}`);
    return { pages, references, searchEntries: index.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    console.log(await validateAssets(process.argv[2] || 'public'));
}
