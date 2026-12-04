# Single-source online picker on 117 · preview.37

Date: 2026-12-04. Exact GitHub-built APK installed over preview.36.

- Tag `v0.1.3-preview.37`, source
  `a7b361c380767875e36e3dde53ca92858a79aabe`, versionCode **39**.
- [GitHub Actions 47348644186](https://github.com/aston314/flick-tv/actions/runs/47348644186)
  passed Go/WebView, pinned TorrServer and Android compilation, package identity
  and signature checks. No local APK compilation.
- APK: 49,386,499 bytes; SHA256
  `a6d1d9ab1a549ebb17981df8ed0e3d651101e482132d9a32c016ad04d2e5904a`.
- Package `tv.flick.local.debug.preview117`; signer SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  Download checksums, native libraries and independent Android apksig checks
  passed. The previous installed APK matches preview.36's checksum and signer.
  `adb install -r` succeeded; package manager confirms versionCode 39.

The old APK and local state were backed up. Flick was backgrounded before
installation, with no available WebView target. After stopping its process,
before/after-install state compares equal: settings, all 71 history entries,
31 watched entries, 28 hidden flags and watched schema. Both SharedPreferences
files also compare byte-for-byte equal. Cold launch succeeded, core and torrent
sidecar report ready, and the movie catalog rendered at CSS 960×540 on SHIELD
Android TV / Android 11 / WebView 120.0.6099.230.

Installed JavaScript loads `catalog-online-picker.js`; the old parallel-fetch
method is absent. The local registry returns default Vidrock for the original
group and 非凡 for regional sources. A separate **detached controller** in the
installed WebView verified both groups using the real local registry and a
synthetic source-resolution response:

- Exactly one default source request and one playback card per group.
- Website and line menus open without additional source requests.
- Website choices count is two for Vidrock/Hexa, five for regional sources.
- Back closes the menu and restores the website button.
- No video request, native playback or visible navigation from this probe.

These controller checks establish installed-WebView behavior, not actual media
availability or native first frame. The user resumed navigating/starting playback
after launch; no automated remote key or video start followed the launch.
Evidence is in sibling `flick-tv-validation/20261204-preview37-117/`.
The health response retains the existing core Config.VersionCode 4; the verified
APK and package manager supply application versionCode 39.
