# Media3 HDR playback recovery and error actions on 117 — 2026-12-06

Source commit: `62aded44` (`Fix Media3 HDR failure focus actions`).
GitHub Actions: https://github.com/aston314/flick-tv/actions/runs/47586507135.
The Go/WebView, TorrServer contract, and Android debug APK jobs passed.

The previous 117 screen showed `ERROR_CODE_VIDEO_FRAME_PROCESSING_FAILED`.
Logcat traced it to Media3 `DefaultShaderProgram.createGlProgram` while
creating the `RgbAdjustment` HDR exposure shader on the NVIDIA device. The
shader effect and its `media3-effect` dependency were removed. HDR detection,
HDR metadata passthrough, and the HDR-capable `SurfaceView` path remain.

The player failure panel now moves focus to **重新播放** on the first failure.
Its retry and return actions are presented in one horizontal row, with visible
labels, a replay-with-play icon, and a left-arrow return icon. Left/Right moves
between the actions; vertical movement remains bounded within the failure
panel. Frontend tests cover focus entry, repeated failure events, labels, icons,
and directional movement.

## CI APK and device result

- Artifact: `flick-tv-117-test-125`, installed as
  `tv.flick.local.debug.preview117`, versionCode 46.
- APK SHA256:
  `40ba5bda2e1dad49952b87a4c2c8ab509b0fb2588c203a0c23ca331176a446d8`.
- Pulled the installed `base.apk` from 117 and confirmed its SHA256 matches
  the CI artifact byte for byte.
- Device: SHIELD Android TV, Android 11, WebView `120.0.6099.230`.
- The exact CI APK installed successfully over the existing preview package.
  On relaunch, the app resumed the same Hexa Alpha stream at 44:17. A captured
  screen showed a decoded video frame and the translated subtitle; the WebView
  player state was `playing` and the error overlay was hidden.
- The failed playback no longer reproduces after removing the GL effect. The
  error panel itself was not re-triggered on the device because playback had
  recovered; its markup and horizontal layout were verified through frontend
  tests and the installed WebView DOM. No claim is made here that the source is
  brighter than before; the removed shader had been the brightness adjustment.

Local validation passed: `./scripts/validate.sh` (Go tests, 271 frontend tests,
JavaScript syntax, and Python tests). No APK was compiled locally.
