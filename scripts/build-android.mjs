import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAssets } from './validate-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const buildDirectory = path.join(root, 'android/app/build');
await mkdir(buildDirectory, { recursive: true });
const staging = await mkdtemp(path.join(buildDirectory, 'hugo-'));
try {
    const build = spawnSync(process.env.HUGO_BIN_PATH || 'hugo', ['--gc', '--minify', '--destination', staging], {
        cwd: root,
        stdio: 'inherit',
    });
    if (build.error) throw new Error('Cannot run Hugo extended; install the documented prerequisites or set HUGO_BIN_PATH', { cause: build.error });
    if (build.status !== 0) throw new Error(`Hugo failed with exit status ${build.status}`);
    console.log('Validated Android assets:', await validateAssets(staging));
    // This entire directory is generated, matching the former CI replace-before-package contract.
    const destination = path.join(root, 'android/app/src/main/assets');
    await rm(destination, { recursive: true, force: true });
    await cp(staging, destination, { recursive: true });
} finally {
    await rm(staging, { recursive: true, force: true });
}
