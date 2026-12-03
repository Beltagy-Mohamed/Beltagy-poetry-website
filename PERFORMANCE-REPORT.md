# Literary site performance review — updated 2026-12-03

## Scope and baseline

Baseline: `af7f75bbd942b5106e9fab4736b30d6b1e71e482`. Changes are local and uncommitted; nothing has been pushed or deployed. The professional portfolio, literary text, content routes, Android application, dependency versions and lockfile are unchanged.

## Image payload follow-up — December 3, 2026

The three biggest rendering images were oversized relative to their display size: the portrait was 921×1024 shown at 56×56 CSS px (48×48 on small screens), the logo was 386×340 used as a 46×46 navbar circle and as favicon/apple-touch icons, and the hero background was a 1024×1024 PNG stretched across the viewport. They were converted to display-sized derivatives; the originals remain on disk unchanged as the measured/contract baseline (`static/images/beltagy.png` still satisfies the existing 700 KiB / 921×1024 RGBA rule, and the desert PNG keeps its audited SHA-256).

- **Hero:** `<picture>` with AVIF (640w/1024w) then WebP (640w/1024w), `sizes="100vw"`, fixed `width`/`height`, `fetchpriority="high"`, and the original PNG as fallback with `alt=""`/`aria-hidden="true"`. A single AVIF `imagesrcset` preload is emitted on the homepage only. No `background-image` request for the old PNG remains.
- **Portrait:** WebP `srcset` at 48/56/96/112 with `sizes="(max-width: 639px) 48px, 56px"` and a small PNG fallback.
- **Logo:** 46/92 navbar WebP with PNG fallback; separate 32/48 favicons and a 180px apple-touch icon. `og:image` still points at the original `images/logo.png`.
- **Derivatives:** 15 files, **290,460 bytes total**, recorded with per-file SHA-256, dimensions and encoder settings in `static/images/optimized-manifest.json`. AVIF quality 52 (640px: 55, 4:2:0, speed 6), WebP quality 80–88, method 6, Pillow 12.1.1.
- **Visual check:** side-by-side comparisons were inspected before wiring: 1024 AVIF vs original desert, 640 WebP vs original, portrait at native avatar size, and logo. Differences were not perceptible at display size; measured PSNR was 36.6–37.0 dB for the desert variants, 38.2 dB for the portrait (MAE 1.45, transparent pixels composited over the card colour), and 32.8 dB for the 92px logo.

**Fresh comparison:** `.scratch/literary-images-20261203/before-home.json` versus `after-home.json`, three cold runs each, same protocol as the font round (fresh Chrome profiles, disabled cache, service-worker bypass, 390×844 mobile viewport with desktop UA, CPU 4×, 150 ms, 1.6 Mbps, 45 s bound). Both batches settled **3/3** with no recorded runtime/network errors.

| Batch / run | FCP | LCP | Window load | Completed encoded bytes |
| --- | ---: | ---: | ---: | ---: |
| Before 1 | 2.384 s | 3.732 s | 13.076 s | 2,340,426 |
| Before 2 | 3.088 s | 3.088 s | 11.533 s | 2,340,426 |
| Before 3 | 1.952 s | 2.572 s | 11.376 s | 2,340,426 |
| After 1 | 2.032 s | 2.996 s | 5.802 s | 607,732 |
| After 2 | 1.896 s | 3.164 s | 4.130 s | 607,732 |
| After 3 | 2.092 s | 2.392 s | 4.959 s | 607,732 |
| **Before median, 3/3 settled** | **2.384 s** | **3.088 s** | **11.533 s** | **2,340,426** |
| **After median, 3/3 settled** | **2.032 s** | **2.996 s** | **4.959 s** | **607,732** |

Median FCP improved **14.8%**, LCP **3.0%** and full window load **57.0%**; total completed encoded bytes fell by **1,732,694 bytes (−74%)**. Because the previous round's load figure was dominated by these images, the large load-time gain is expected rather than surprising. The LCP improvement is small in absolute terms and this round should not be read as solving every rendering delay.

Two causes explain why load moved far more than LCP. `load` waited on ~1.57 MB of images, so removing 1.54 MB is what produced the 57% gain. The LCP picture is different: in all three before runs the LCP element was the typewriter text `SPAN`, not an image; after the change the hero image became fast enough to win in two of three runs (2,996 ms and 2,392 ms) while one run still reported text (3,164 ms). The 3.0% median gain therefore reflects a changed LCP candidate — a much faster image replacing a late text paint — not a uniform rendering improvement, and the score is not comparable element-for-element. Image bytes per run fell from **1,568,854** to **30,261** (desert 815,054 → 27,448 as AVIF; portrait 653,205 → 1,772 as a 48px WebP; logo 100,595 → 1,041). Each after run requested exactly **3 content images** (two favicon variants add ~5.7 KB) and never fetched `desert_bg.png`, `beltagy.png` or `logo.png`.

**Verification:** `node --test tests/image-payload.test.mjs` failed first against the old markup, then passed **7/7** after wiring. The full suite passed **79 tests, 0 failures, 0 skips** (34,266.93 ms) after the final review remediation, including an updated `image-only-hero` regression that still proves it detects a `<video>`/`.mp4` regression while allowing `<picture>` sources. Direct system-Hugo production build: **123 pages / 103 static files**. Browser QA passed on root mobile, root desktop and a GitHub-Pages-prefixed mobile build: AVIF selected, correct derivative widths, `object-fit: cover`, `alt=""`+`aria-hidden`, overlays and divider intact, mobile menu working, no `desert_bg.png`/`logo.png` requests, no runtime errors. `og:image`, content, typography and all previous font work are unchanged.

## Local-font follow-up — December 3, 2026

The six used families now load from the website origin: Amiri, Aref Ruqaa Ink, IBM Plex Sans Arabic, Reem Kufi, Scheherazade New and Poppins. The same 19 supplied style/weight combinations and provider Unicode ranges are retained, with native `font-display: swap` and demand loading. The unused Cairo import was omitted; existing Tailwind/font stacks and synthetic matching behavior are unchanged. No blanket font preloads, JavaScript loader, new package or font substitution was introduced.

`assets/css/fonts.css` is fingerprinted by Hugo. `static/fonts/` contains 56 deduplicated official WOFF2 files, six complete license notices, provider CSS and source/hash provenance. The WOFF2 inventory is **1,443,624 bytes on disk**, not the initial transfer. Fonts used by search, desktop navigation and image export are included. A real prefixed build exposed a doubled-prefix stylesheet URL; using `.Permalink`, consistent with the existing main stylesheet, corrected it. A new real-Hugo regression covers root/prefixed home and nested output, including an actual failing old-expression control.

**Fresh comparison:** `.scratch/literary-fonts-20261203/before-home.json` versus `after-home.json`. Each batch contains three cold runs; **all 3 of 3 settled**, with no recorded runtime/network errors. The protocol and browser environment match exactly: fresh Chrome profiles, disabled cache, service-worker bypass, 390×844 mobile viewport with desktop UA, CPU 4×, 150 ms, 1.6 Mbps and a 45-second bound. The final-source after batch started at **2026-12-02 22:38:57 UTC**. These are local bounded lab observations, not field Core Web Vitals, a Lighthouse score or deployed-site measurements.

| Batch / run | FCP | Last observed LCP | Full window load |
| --- | ---: | ---: | ---: |
| Before 1 | 2.036 s | 3.304 s | 11.524 s |
| Before 2 | 3.208 s | 3.844 s | 12.653 s |
| Before 3 | 2.504 s | 3.556 s | 11.880 s |
| After 1 | 2.056 s | 3.892 s | 11.613 s |
| After 2 | 1.960 s | 2.944 s | 11.633 s |
| After 3 | 1.940 s | **15.388 s** | **15.237 s** |
| **Before median, 3/3 settled** | **2.504 s** | **3.556 s** | **11.880 s** |
| **After median, 3/3 settled** | **1.960 s** | **3.892 s** | **11.633 s** |

Median FCP improved **21.7%** and load improved **2.1%**, but observed LCP was **9.4% slower**. The third after sample's large background-image LCP is retained, not discarded: its desert-image response ended at 15.228 s, followed by the 15.388 s LCP observation. Therefore this batch does **not** demonstrate an across-the-board rendering-speed improvement. The earlier trial batch is preserved as `after-home-pre-prefix-fix*`; its better LCP median is not substituted for the final-source result. This new before batch is also distinct from the older image-only batch below that had a font timeout.

Every final run made **zero Google Fonts requests**. Each before/after navigation requested 13 Font resources representing 11 unique font URLs; after resources were all same-origin and HTTP 200. Font transfer was not reduced: completed CDP font bytes were approximately 386.6 KB before and 387.1 KB after, with total completed encoded bytes approximately 2.315 MB and 2.340 MB respectively. The verified benefit is removal of the third-party font dependency and faster first paint in this sample, not a smaller font payload or guaranteed timing for every visitor. Font-origin blocking in browser QA did not prevent custom-font rendering or export.

**Verification:** the final full suite passed **72 tests, 0 failures, 0 skips**. Direct system-Hugo canonical-production and project-prefix builds each generated **124 pages and 87 static files**, without installing dependencies. Final-source root mobile and desktop browser journeys passed all eight checks each: actual custom glyphs for all 19 supplied combinations, native search/theme/navigation, representative poetry/quote/thought pages and fresh native-click PNG exports. Exports were 4000×8348 mobile and 4000×7136 desktop; Arabic rendering was visually checked. Both journeys recorded 94 same-origin HTTP-200 font requests, no Google Fonts attempts and no runtime exceptions.

**Project-prefix QA:** the final desktop journey passed all eight checks, including 19 custom faces and a fresh 4000×7136 PNG, with 94 same-origin HTTP-200 font requests and no Google font attempts or runtime exceptions. An initial font-metadata probe ran before layout/paint readiness; the scratch runner now waits for layout, loaded fonts and a frame before inspecting actual glyphs, without changing assertions or production code.

**Unresolved mobile QA limitation:** three unprofiled prefixed mobile journeys verified home, search, all 19 faces, poetry, a fresh PNG and quotes, but did not complete the last thought-page transition. Failed reports are retained; later diagnostic evaluation also timed out. Fresh isolated navigation to that exact thought page passed with complete load, loaded fonts, actual Amiri glyphs and local HTTP-200 font resources. A further combined mobile journey passed all eight checks with CDP profiling/debugging enabled before the last navigation, including a new 4000×8348 PNG and 94 successful font requests. This instrumentation-sensitive pass does **not** establish that the ordinary sequence is fixed. The cause remains unproven; no all-green unprofiled mobile-prefix journey or speculative production fix is claimed.

The served candidate matches the rebuilt file byte for byte; rendered body content and the protected image-only homepage/JavaScript/main-CSS/desert-image hashes are unchanged. Independent read-only review accepted the bounded font-delivery source and numerical evidence with the combined mobile-prefix limitation left open. Exact regression controls, both internal passes, browser artifacts and review scope are recorded in `.scratch/literary-fonts-20261203/review.md`. All changes remain local, uncommitted and unpublished.

## Earlier image-only follow-up — December 2, 2026

The homepage video/source and its video-only animation were removed, retaining the exact existing desert image, overlays and layout. Navbar hero detection now uses an explicit `data-home-hero` marker instead of the removed video classes. All changes remain local and unpublished.

**Fresh evidence:** `.scratch/literary-performance-20261202/image-only-home.json` and its three per-run JSON/PNG files, started at **21:26:42 UTC**. Same protocol as before: three sequential fresh Chrome processes/profiles, disabled HTTP cache, bypassed service workers, 390×844 mobile viewport, CPU 4×, 150 ms latency, 1.6 Mbps. These are local lab observations, not production/field results or a Lighthouse score.

| Fresh image-only run | FCP | Last observed LCP | Full window load | Outcome |
| --- | ---: | ---: | ---: | --- |
| 1 | 2.608 s | 4.940 s | 29.631 s | Settled |
| 2 | 4.236 s | 5.072 s* | Not reached | Timed out at the 45 s observation limit |
| 3 | 4.000 s | 4.680 s | 24.277 s | Settled |
| **Median of the 2 settled runs only** | **3.304 s** | **4.810 s** | **26.954 s** | **2 of 3 settled** |

\* Run 2's LCP is provisional at timeout and is excluded from the settled-run medians. Its content was visible and the overlay dismissed, but fonts were still loading and 11 Google Fonts requests remained pending. The raw timed-out result is retained; the measurement returned nonzero rather than declaring all runs successful. No replacement batch or cherry-picked three-success summary was substituted.

All three runs recorded **zero video/Media requests**, the retained desert image returned **HTTP 200 in every run**, and no runtime/network errors were recorded (pending requests are separate from errors). The image's SHA-256 remains `9c6f097b253a716533cc0c650face6fdee74f090c12c825ac315d2164fb69334`.

**Interpretation:** these fresh timings do not demonstrate an additional speedup. The previous candidate medians were FCP 2.088 s, observed LCP 4.504 s and load 11.581 s; the new batch is slower and incomplete amid external-font delivery variability. The old video request already failed in the previous environment, so attributing the timing difference solely to video removal would be invalid. Removing that request is confirmed; a causal loading-speed improvement is not.

The seven new regressions cover removal, unchanged image/overlays, homepage top/scroll/menu behavior, non-home behavior and restored scroll positions. The full suite passed **65 tests without failures or skips**. A real-browser image-only check matched the original navbar's recorded top/native-wheel states, verified zero video elements/requests and the retained background, then returned to the top for a screenshot. Its interaction gate waits for parsed DOM, loaded site handlers and dismissed overlay—not external-font completion. Separate full-load QA attempts timed out on external resources; one is retained as `image-only-browser-font-timeout.json`. This interaction check does not turn the timed-out performance run into a pass.

The direct system-Hugo production build succeeded with **124 pages and 23 static files**. The npm build wrapper separately failed while trying to download its missing Hugo binary; the equivalent installed Hugo extended 0.157.0 executable was used without changing dependencies. The existing baseline taxonomy-template warning remains. Exact scope, negative-control evidence, build limitation and independent-review record are in `.scratch/literary-performance-20261202/image-only-review.md`.

Independent read-only Critic review found no production-code blocker or numerical discrepancy. Two low-severity evidence-wording findings (frozen-control provenance and exit-status attribution) were corrected and independently confirmed closed. No new full dark-mode/menu-click journey is claimed; their relevant markup and logic are preserved, with focused navbar/menu-guard regressions and the native top/scroll check above.

## Earlier measured homepage results (before the image-only follow-up)

Three cold runs per batch, headless Chrome 158, 390 × 844 CSS pixels, 4× CPU slowdown, 150 ms network latency, 1.6 Mbps in each direction. Each navigation used a new browser profile with HTTP cache disabled. Medians below are seconds:

| Metric | Original | First candidate batch | Final candidate batch |
| --- | ---: | ---: | ---: |
| First Contentful Paint | 10.704 | 4.268 | 2.088 |
| Last observed LCP candidate | 29.824 | 5.912 | 4.504 |
| DOMContentLoaded | 26.838 | 7.520 | 4.299 |
| Load event | 26.856 | 14.805 | 11.581 |

All nine measured navigations settled without a harness timeout. Final candidate FCP ranged from 1.972 to 2.604 seconds; observed LCP ranged from 4.256 to 11.620 seconds. These are local laboratory observations, not field Core Web Vitals, a Lighthouse score, or a guarantee for every visitor. Mobile viewport/touch emulation retains the desktop browser user agent. Batches were sequential, not interleaved; external fonts, network conditions and host load vary. The difference between the two candidate batches must not be attributed to changing optional-library URLs: those libraries are not requested on initial navigation. The original typewriter text and timing remain unchanged.

Reports and per-run screenshots are retained locally under `.scratch/literary-performance-20261202/`: `baseline-home.json`, `candidate-home.json`, and `candidate-home-final.json`. These batches precede the final path-only runtime-URL correction and stricter harness paint-completion guard; those changes have separate regression and browser verification below. The valid control and candidate servers use ports 8865 and 8866. Port 8765 belongs to an unrelated server and was excluded from measurements.

## Earlier changes and deletion evidence

- Replaced the full 1,956-icon Lucide catalog with the 29 icons actually referenced by templates and feature code: 401,906 → 7,539 bytes in this checkout. The original renderer and exact SVG geometry are preserved and tested. `scripts/build-icons.mjs` validates the audited upstream source before regeneration; license and regeneration instructions are included.
- Recompressed the homepage portrait losslessly: 852,779 → 653,016 bytes. Decoded RGBA pixels, dimensions and transparency were compared with the original and are identical. The desert background was left alone because tested conversions were larger or not pixel-identical.
- Deferred initial scripts, self-hosted the existing AOS 2.3.1, and made the loading overlay fail open instead of leaving reading dependent on optional remote scripts. Animation settings are preserved.
- Load search and image export only on use. The previously disconnected feature scripts are wired to their existing controls; they were not deleted as if unused. Failed loads release their pending state so the reader can retry.
- Self-hosted the same existing Fuse 6.6.2 and html2canvas 1.4.1 distributions after a real browser reproduced unreliable CDN loading. Versioned files, full licenses and hash-pinned provenance are under `static/vendor/`. This adds no new library or version upgrade.
- Removed a duplicate initial icon-render pass and unconsumed `body.loaded`/`hero-video` hooks after tracing consumers. Existing inline card, welcome, copy, share, Like and export handlers remain available.
- Extracted identical quote/thought prose styles into one partial at their original cascade positions. The expanded output matches the original; this is source deduplication, not a claimed runtime speed gain. Main CSS and ambiguous selectors were deliberately preserved.
- Corrected five runtime URL expressions to retain the GitHub Pages project prefix, including on nested pages. This prevents search/index/export asset requests from incorrectly targeting the domain root; HTML script/link URL expressions and Hugo configuration are unchanged.

## Earlier verification and review

- Final `npm test`: 58 passed, 0 failed, 0 skipped, including asset, lazy-loading, vendor, project-URL, prose-style, download-isolation and real-Chrome harness regressions. The quality gates are in `CONSTRAINTS.md`.
- `scripts/check-reader-features.mjs` passed all nine mobile reader checks: no optional startup requests; theme persistence; menu/icon state; search failure/retry and index reuse; filters; Like/clipboard; export failure recovery; and an actual new PNG download. The exported PNG was 4000 × 2824 and was visually inspected for readable Arabic and clipping.
- Each reader invocation now uses its own download directory. Regression tests prove that a PNG from an older invocation cannot satisfy a failed new export. The complete journey was repeated successfully in an already-used report folder after this fix.
- Desktop 1365 × 900: three real-browser checks passed for visible reading/navigation/icons with optional resources blocked, usable reading after search failure, and successful search retry. No runtime exceptions were recorded.
- After the final project-URL correction, the candidate was rebuilt from the final source and both sweeps were repeated: all nine native-input mobile checks and all three desktop checks passed again, with no runtime exceptions. The final mobile invocation downloaded a new 1,118,561-byte PNG at 4000 × 2824 into its own isolated directory. Evidence: `.scratch/literary-performance-20261202/reader-journeys-final/report.json` and `desktop-final.json` in the same audit directory.
- Independent Standards and Spec reviewers found no actionable production issues. The final Critic identified the download-test false-positive risk; it was reproduced against the old runner, fixed and reverse-checked. The Critic independently inspected the repeated-run artifacts and confirmed C1 closed. Separate read-only follow-ups confirmed the measurement paint-readiness guard and final five-expression project-URL correction with no actionable finding. The parent executed the runtime gates; reviewers did not claim to rerun them.
- The measurement harness now refuses to call an unpainted, otherwise quiet document settled. A delayed-reveal real-Chrome regression failed before the guard, passed with it, failed again without it, and passed in the final suite. The nine saved homepage samples already contain positive native paints; they were recorded before this stricter completion gate was added.
- Original and candidate HTML route inventories match: 118 HTML routes; the final canonical production build succeeded with 124 generated pages and 23 static files, including the optional vendor assets. The taxonomy-template warning also reproduces in the unchanged baseline. Protected content/configuration/Android/deployment/lockfile paths and whitespace checks passed.
- An additional build served at `/Beltagy-poetry-website/` passed four real-Chrome checks: readable home without optional startup requests, working prefixed search/index requests, all five configured URLs retaining the prefix on a nested quote, and a new 4000 × 2824 PNG downloaded from that nested page. No runtime exceptions were recorded. Static canonical-output checks verified 580 runtime URLs across 116 rendered pages, all referenced assets present, no localhost URLs, and both Google verification endpoints byte-identical to source/control. These complement rather than replace the native-input mobile journeys.

## Remaining limitations

In the earlier batches above, the external Mixkit background video failed with `net::ERR_BLOCKED_BY_ORB` in every original and candidate measurement in this environment. Those historical results include the video element and its failed request; they are not image-only measurements. Font delivery was external in those historical batches; the latest follow-up removes that runtime dependency. The oversized rendering images also dominated the cold transfer in those batches; the image follow-up above replaces them with display-sized derivatives. The benefit is bounded by the lab protocol: it was measured at 390×844 with 1.6 Mbps, and no large-screen or high-density desktop measurement was taken. LCP gains were modest (3.0%) and should not be generalized to every device or network.

No exhaustive cross-browser/device, accessibility, Android or native-share audit is claimed. Earlier PNG/clipboard checks covered a representative quote; the font follow-up additionally downloaded representative poetry PNGs, but not every content/export combination. The combined prefix-journey limitation is disclosed above. Existing unrelated newsletter and reading-tools issues were documented and left outside this performance patch. No speculative deletion of CSS, images or Android assets was used to inflate improvement claims.
