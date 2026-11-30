# Unified startup verification — 2026-11-30

Source: `a56af7781c57e379689d36f7ad44a9a933747f5c`.
GitHub run: https://github.com/aston314/flick-tv/actions/runs/46383641391.
Go/WebView, Rust and Android ARM64 jobs passed. The exact CI APK was installed
as `tv.flick.local.debug.preview117`; the original installation was preserved.
APK SHA256: `fda57920de3870ea3e7d0ef65d7e8a93a643077e8ad1b239afc30c737027614b`.

Device: SHIELD Android TV, Android 11/API 30, arm64-v8a, WebView
120.0.6099.230. Native bounds: 1920×1080. Web viewport: 960×540.
ADB screenshot output: 3840×2160.

Observed on the device:

- Native startup shows the dark gradient, rounded star logo and rotating
  cyan/purple outer ring. Name/status and version occupy separate rows.
- A 12-second cold-start recording shows one startup composition followed
  directly by the homepage. There is no second WebView splash in that recording.
- Delaying `/api/library` with a temporary DevTools new-document interceptor
  keeps the native cover visible; the web startup has `visibility: hidden`
  and `#app` remains hidden. The interceptor is not part of the product.
- Injecting a startup failure keeps the same composition, removes the ring
  and displays the native error. UIAutomator reports the native retry button
  as focused, with the WebView excluded from focus.
- D-pad OK on Retry recreates the WebView and opens the homepage. The new page
  has no injected delay, its startup is hidden and focus is `nav-movies`.
- Logcat records `Startup ready: native cover released after WebView frame`
  after successful initialization, including retry. No AndroidRuntime crash
  occurred during the loading/error/retry check.

Local evidence directory: `/tmp/flick-startup-117-46383641391/` (temporary;
contains `cold-start.mp4`, `native-loading.png`, `native-error.png`,
`error.xml`, `home-after-retry.png` and the preview-data backup).

This is Android 11 device evidence. Android 6 native rendering and WebView
compatibility have not been verified on hardware in this check.
