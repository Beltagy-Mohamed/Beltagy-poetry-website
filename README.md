# Beltagy-poetry-website
ديوان بلتاجي الرمحي موقع أدبي متخصص في الشعر النبطي والتراث الشفاهي وأدب البادية

Arabic/RTL poetry, quotations and reflections, built with Hugo, Tailwind/PostCSS and
small browser scripts. The Android project wraps the same site in a WebView.

**Site:** https://beltagy-mohamed.github.io/Beltagy-poetry-website/

## Edit and build

- Content: `content/arabic/`; layouts: `layouts/`; styles/main JS: `assets/`;
  feature scripts and images: `static/`.
- Use Node.js 20+ and **Hugo extended 0.157.0** for the checked Android generation
  path. Keep the canonical origin/subpath in `hugo.toml` aligned with
  `OfflineAssetPath.java` and `MainActivity.kt` if moving the site.
- With Hugo already installed, run from the repository root:

```powershell
npm ci --ignore-scripts
hugo server -D
# Production output (without drafts or live-reload):
hugo --gc --minify
node scripts/validate-assets.mjs public
```

`npm run build` is also available. Its `hugo-extended` wrapper otherwise downloads
its own local binary; to reuse an installed binary, first set
`$env:HUGO_BIN_PATH = (Get-Command hugo).Source` in PowerShell. Do not edit
generated `public/` output. The Pages workflow publishes that output; the public
URL and the existing literary layouts are unchanged.

## Android: one source of truth

Prerequisites: the above web dependencies, JDK **21**, Android SDK platform/build
tools **36**, and the Gradle wrapper's dependencies. Set `ANDROID_HOME` or an
uncommitted `android/local.properties` for the SDK. No SDK is installed by local
generation scripts.

```powershell
# Refresh and validate the reviewable, committed snapshot without an Android SDK:
node scripts/build-android.mjs
node scripts/validate-assets.mjs android/app/src/main/assets
# Direct packaging (also used by the Android CI workflow):
./android/gradlew.bat --project-dir android assembleDebug testDebugUnitTest
```

On Linux/macOS use `./android/gradlew`. `preBuild` invokes the same Node generator
before packaging, so direct Gradle/Android Studio builds cannot silently reuse an
old asset snapshot. The generator builds into an isolated staging directory,
validates local CSS/script/search links, then **replaces**
`android/app/src/main/assets/`. This directory contains generated files only;
edit Hugo sources instead and regenerate. Replacing the tree deliberately removes
obsolete fingerprints, not authored content. The historical packaged poem slug
has a Hugo alias to its maintained page. Generation and CI retain the canonical
HTTPS subpath rather than switching to `file://` or root-relative deployment.

The interceptor uses `OfflineAssetPath` to decode UTF-8 path segments once and
reject foreign origins, incorrect prefixes/ports, traversal, encoded separators,
control characters, invalid UTF-8 and double-encoded escapes. It ignores query
and fragment data for asset lookup, preserves literal `+`, and keeps the existing
network fallback for a valid but missing bundled asset.

## Features and network limits

- Basic HTML reading, local CSS, images, icons and routes are bundled. Literal and
  percent-encoded Arabic routes map to the same assets.
- Search fetches the bundled `index.json`, but **Fuse.js 6.6.2 is external**
  (jsDelivr). Image export requires external **html2canvas 1.4.1** (cdnjs).
  These are not cold-cache/offline feature guarantees.
- Google Fonts, AOS 2.3.1 (unpkg), the Mixkit hero video and Giscus comments also
  require network access. The newsletter submits to Formspree only on submission;
  social/archive links leave the site. Third-party requests expose ordinary
  request metadata, and externally loaded scripts execute in the page origin.
- Web browser PNG downloads are covered by regression checks. Android
  WebView/blob-download behavior and airplane-mode operation still require a
  device/emulator check; a debug APK build alone does not establish either.

## Regression checks

No global test packages or browser downloads are needed. With the installed
Chrome browser, install optional test libraries into an ignored local directory:

```powershell
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
npm install --prefix .test-tools --no-package-lock --no-audit --no-fund playwright@1.58.2 fuse.js@6.6.2 html2canvas@1.4.1 aos@2.3.1
node --test tests/assets.test.mjs tests/snapshot.test.mjs tests/site.test.mjs
node tests/test-resolver.mjs
# Repeat browser checks against the actual generated Android tree:
$env:SITE_DIR = 'android/app/src/main/assets'
node --test tests/site.test.mjs
Remove-Item Env:SITE_DIR
```

Set `CHROME_PATH` if Chrome is not at the default Windows path. `JAVA_HOME` must
point to a JDK; the standalone resolver checks work with JDK 17 and compile the
production resolver for Java 8 compatibility. They are JVM checks, not Android
instrumentation. Browser tests serve only local output, fulfill pinned library
requests from the isolated test packages and block all other external requests;
they never probe the deployed site. A separate case blocks third-party libraries
too. See the test names for search readiness, Arabic navigation, PNG exports,
the legacy route and asset-link boundaries.

Verification limits: local web builds and browser/JVM checks do not certify a
published APK. In the remediation environment SDK 36 was present, but no device
was connected; Android Gradle dependency resolution did not complete and JDK 21
was not available. No emulator/SDK/JDK was installed to conceal that limitation.
### Performance and quality checks

- Build with Hugo **extended v0.157.0** and the dependencies in `package-lock.json`.
- The dependency-free browser checks use **Node.js 24+** and currently default to Windows Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`. The `openBrowser({ chromePath })` API accepts another executable when used programmatically.
- The quality bar lives in `CONSTRAINTS.md`: meet it or explain the blocker; never silence a check to get green.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
# Use the installed system Hugo; --ignore-scripts avoids downloading another Hugo binary.
hugo --gc --minify
npm test
```

`npm test` includes asset, loading, style-preservation and real-browser harness tests. It does not submit forms or publish the site. No additional browser-testing package is required.

### Browser verification

Build the candidate for a free local port, serve it, then run the checks from the repository root. Keep the server in a separate terminal.

```powershell
hugo --gc --minify --baseURL http://127.0.0.1:8866/ --destination .scratch/literary-performance-20261202/candidate-public
python -m http.server 8866 --bind 127.0.0.1 --directory .scratch/literary-performance-20261202/candidate-public
```

```powershell
node scripts/check-reader-features.mjs http://127.0.0.1:8866/ .scratch/reader-check
node scripts/measure-page.mjs http://127.0.0.1:8866/ .scratch/measurement.json
```

The reader check uses genuine clicks, clipboard access, failed-resource injection and a PNG download. The measurement defaults to three cold mobile-sized runs, 4x CPU throttling, 150 ms latency and 1.6 Mbps. Run comparisons sequentially without concurrent builds or browser tests. Reports are local lab observations, not field Core Web Vitals or a guarantee for every device. Remote font and background-video availability can affect results.

### Asset maintenance

The initial Lucide bundle contains only the site's referenced icons, preserving the audited v1.16.0 renderer and geometry. `scripts/build-icons.mjs <original-v1.16.0-bundle> [output]` verifies the original source hash before regeneration. Add literal `data-lucide` references before regenerating; computed names require an explicit audit. Upstream licensing is in `static/js/LUCIDE-LICENSE.txt`.

Do not delete selectors or inline-handler globals just because an HTML-only scan misses them. Check dynamic JavaScript, Hugo templates, `@apply` consumers and the separate Android application. Production prose styles intentionally share a partial without changing their cascade position.