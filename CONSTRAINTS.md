# Code and performance regression contract

Preserve the existing Hugo/Tailwind site, literary content, routes, typography, and interactions. Prefer the smallest measured change over new frameworks or speculative abstractions. The quality bar lives in this file: meet it or report why it cannot be met; never silence a check to get green.

## Enforced asset safeguards

These are implementation regression limits derived from the audited assets, not an owner-approved universal loading-time SLA.

| Contract | Limit / invariant | Enforcement |
| --- | --- | --- |
| Initial icon bundle | At most 16 KiB raw and 5 KiB gzip; all referenced icons remain available | `node --test tests/icons.test.mjs` |
| Icon rendering | Original SVG geometry, defaults, scoped rendering, custom icons, and unknown-icon behavior remain intact | `node --test tests/icons.test.mjs` |
| Vendor regeneration | Reject unaudited source without changing the shipped bundle | `node --test tests/icons.test.mjs` |
| Homepage portrait | At most 700 KiB; original PNG dimensions and RGBA format | `node --test tests/portrait.test.mjs` |
| Optional libraries | Existing audited Fuse 6.6.2 and html2canvas 1.4.1, complete licenses, on-origin URLs | `node --test tests/optional-vendor.test.mjs` |

## Change gates

Run `npm test` for the full regression gate. Lazy-load failure, concurrency and retry contracts are checked by `tests/loading.test.mjs`; shared prose styles by `tests/style-cleanup.test.mjs`; fresh-download isolation and current optional-resource detection by `tests/reader-downloads.test.mjs`.

- Every behavioral fix starts with a failing regression for the named defect. Check the baseline control, not just the fixed implementation.
- No skipped tests, weakened assertions, broad error suppression, or threshold reductions to hide a failure.
- Run the existing production build and applicable tests after the last modification. Document commands, exit codes, failures, and untested paths.
- Keep local lab measurements separate from field performance. Compare the same browser, viewport, cache, network, and CPU settings.
- Trace dynamic classes, inline handlers, generated output, and other consumers before deleting code. An unreferenced-looking global is not automatically dead code.
- Dependencies, release metadata, and deployment remain coordinator-owned. Installation of new libraries, upgrades, commits, pushes, and publishing require separate permission.
