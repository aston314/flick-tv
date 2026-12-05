# Subtitle switch and loading update on 117 · preview.39

Date: 2026-12-05. Installed the exact GitHub-built preview over preview.38.

- Tag `v0.1.3-preview.39`; source `29c6891fd1cf143102739bd8eebac5196da71f57`.
- VersionCode **41**, package `tv.flick.local.debug.preview117`.
- [GitHub CI 47483265028](https://github.com/aston314/flick-tv/actions/runs/47483265028)
  passed Go/WebView/race checks, pinned TorrServer tests, Java compilation,
  APK compilation, badging, signature and release packaging. No local APK build.
- APK size: 49,388,672 bytes; SHA256
  `e6752eaf03f4a812a0e9c5a7477a159da44352982a1712bb92b4e1ff8c2a74ed`.
- Signer SHA256:
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  Local apksig verification and downloaded checksums pass; signer matches the
  previous installed package. Native library/ABI checks pass.

The old APK and application state were backed up. A read-only probe initially
found playback; the user had left playback by the stop-for-update check, which
reported `wasPlaying:false`. The app was stopped before its final state snapshot.
`adb install -r` succeeded, and package manager confirms versionCode 41.

Stopped-app before/after-install comparisons retain settings, all 72 history
entries, 32 watched entries, 28 hidden flags and watched schema. WebViewChromium
preferences compare byte-for-byte equal. WebView's origin-visit bookkeeping
changed its visited-origin set as the app restarted; this does not alter the
Go-owned settings/history data. No user data was restored over newer state.

The app started successfully on SHIELD Android TV / Android 11 / WebView 120.
`/health` returns ready with torrentSidecar enabled. A screenshot shows the user
navigating the real torrent source chooser after installation. No automated
remote keys or new playback were issued. Captured new-process logcat contains
no fatal/uncaught exception.

A hidden, detached controller in the installed WebView (960×540) verifies the
64-pixel buffering ring, subtitle-search/download rings, failure/cancellation
cleanup, same-track reselection without reset, and an actual controller selection
change with exactly one selected row among 36 controlled tracks. Native commands
were stubbed for these checks; no real media was altered. Actual mpv switching
frame times and sustained playback have not been measured by this check.

Evidence is in sibling `flick-tv-validation/20261205-preview39-117/`.
