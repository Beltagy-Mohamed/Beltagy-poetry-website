# Existing optional libraries

These are unchanged distributions of the versions already referenced by the site. They load only after opening search or requesting an image, not during initial navigation. Local hosting avoids making those actions depend on third-party CDN availability. This is not an upgrade or an npm dependency change.

## Fuse.js 6.6.2

- Source: https://cdn.jsdelivr.net/npm/fuse.js@6.6.2/dist/fuse.min.js
- SHA-256: `c57339c3fa16b1d69d9a6b46749a8139ef8d4fc9bbfe48144ff897aa7d4222ec`
- License source: https://raw.githubusercontent.com/krisk/Fuse/v6.6.2/LICENSE
- Full Apache 2.0 license and upstream header retained in `fuse-6.6.2/`.

## html2canvas 1.4.1

- Source: https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js
- SHA-256: `e87e550794322e574a1fda0c1549a3c70dae5a93d9113417a429016838eab8cb`
- License source: https://raw.githubusercontent.com/niklasvh/html2canvas/v1.4.1/LICENSE
- Full MIT license and upstream header retained in `html2canvas-1.4.1/`.

Downloaded on 2026-12-02. Replacements require an explicit version, license and regression-test review; do not silently substitute a latest-version URL.
