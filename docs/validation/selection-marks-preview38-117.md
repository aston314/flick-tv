# Shared selection marks on 117 · preview.38

Date: 2026-12-05. Exact GitHub-built APK installed over preview.37.

- Tag `v0.1.3-preview.38`, source
  `7ecde41f969eb7c6b54df67a09e5d315c1e225da`, versionCode **40**.
- [GitHub Actions 47463319580](https://github.com/aston314/flick-tv/actions/runs/47463319580)
  passed Go/WebView, pinned TorrServer and Android build/package/signature jobs.
  No local APK compilation.
- APK: 49,388,441 bytes; SHA256
  `774e87933de5f289ddf427f17ae35bffdcfc40b7e120bd4db2a6048257cadba0`.
- Package `tv.flick.local.debug.preview117`; signer SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  Local checksums, native-library and Android apksig verification passed. The
  previous installed APK matches preview.37's bytes and signing identity.
  `adb install -r` succeeded; Android package manager confirms versionCode 40.

The previous APK and local state were backed up. No Flick WebView target was
available immediately before installation, so the app was stopped through its
lifecycle. Stopped-app before/after-install comparisons preserve settings,
all 71 history entries, 31 watched entries, 28 hidden flags and watched schema.
Both SharedPreferences files compare byte-for-byte equal.

Cold launch succeeded on SHIELD Android TV / Android 11 / WebView 120, with
CSS viewport 960×540. Core and embedded torrent sidecar report ready. A detached
controller in the installed WebView used controlled menu data and no playback
commands to verify shared SVG marks in speed, quality, audio, embedded subtitles,
translation mode/order, translation target and subtitle download language menus.
Native and downloaded subtitle marks also passed. Installed batch/checkbox
assets and the duplicate-source-status removal were confirmed present.

The user resumed navigating after launch. A read-only screenshot shows the real
source chooser with Hexa selected: the shared SVG is visible and the redundant
source/line status row is absent. No automated remote key or video start followed
the launch. No fatal/uncaught errors appeared in the captured new-process logcat.
These checks do not establish sustained media playback or every native menu's
rendering. The health response retains core Config.VersionCode 4; the verified
APK/package manager supplies application versionCode 40.

Evidence is in sibling `flick-tv-validation/20261205-preview38-117/`.
