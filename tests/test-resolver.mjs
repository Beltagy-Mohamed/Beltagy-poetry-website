import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const javaDirectory = 'android/app/src/main/java/com/example/beltagy';
const output = path.join(root, '.verification/resolver');
await mkdir(output, { recursive: true });
let source = path.join(root, javaDirectory, 'OfflineAssetPath.java');
if (process.argv.includes('--legacy')) {
    // Reproduce the pre-fix inline Kotlin string algorithm on the JVM, not an Android runtime.
    const original = execFileSync('git', ['show', 'af7f75bbd942b5106e9fab4736b30d6b1e71e482:' + javaDirectory + '/MainActivity.kt'], { cwd: root, encoding: 'utf8' });
    assert.ok(original.includes('var path = url.substring(baseUrl.length)'));
    assert.ok(original.includes('path = path.substringBefore("?").substringBefore("#")'));
    assert.ok(original.includes('if (path.isEmpty() || path.endsWith("/"))'));
    source = path.join(output, 'OfflineAssetPath.java');
    await writeFile(source, `package com.example.beltagy;
public final class OfflineAssetPath {
    public static String resolve(String url) {
        String base = "https://beltagy-mohamed.github.io/Beltagy-poetry-website/";
        if (url == null || !url.startsWith(base)) return null;
        String path = url.substring(base.length()).split("\\\\?", 2)[0].split("#", 2)[0];
        if (path.isEmpty() || path.endsWith("/")) path += "index.html";
        return path;
    }
}`);
} else {
    const activity = await readFile(path.join(root, javaDirectory, 'MainActivity.kt'), 'utf8');
    assert.ok(activity.includes('OfflineAssetPath.resolve(url)'), 'Android interceptor must use the JVM-tested path resolver');
}
const executable = name => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', name) : name;
execFileSync(executable('javac'), ['--release', '8', '-encoding', 'UTF-8', '-d', output, source, path.join(root, 'tests/OfflineAssetPathTest.java')], { stdio: 'inherit', timeout: 30000 });
execFileSync(executable('java'), ['-cp', output, 'OfflineAssetPathTest', path.join(root, 'android/app/src/main/assets')], { stdio: 'inherit', timeout: 30000 });
