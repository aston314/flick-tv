# Direct online sources on 117 · preview.36

Date: 2026-12-04. Exact GitHub-built APK installed over preview.35.

- Tag `v0.1.3-preview.36`, source
  `12ab353131b5d8f2a0c7a13132d0de748ca5b951`, versionCode **38**.
- [GitHub Actions 47338836044](https://github.com/aston314/flick-tv/actions/runs/47338836044)
  passed Go/WebView, pinned TorrServer race/playback tests, Android compilation,
  package identity and signature checks. No APK was compiled locally.
- APK: 49,379,194 bytes; SHA256
  `e113892ae4258dd6480ec351c4d29231a3ef80f66d642121aca0cda01894139e`.
- Package `tv.flick.local.debug.preview117`; signer SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  Local checksum/native-library checks and independent Android apksig
  verification passed. The old installed APK matches the preview.35 checksum
  and the new APK's signer. `adb install -r` succeeded; package manager confirms
  versionCode 38, minSdk 23 and versionName `0.1.3-debug-117`.

Device: SHIELD Android TV / Android 11 / WebView 120.0.6099.230 / CSS 960×540.
The old APK and state were backed up. Before installation, the player reported
no active item. Stopped-app state compared equal after covering installation:
settings, all 65 history entries, 28 watched entries, 28 hidden flags and watched
schema. Both SharedPreferences files also compare byte-for-byte equal.

Cold launch succeeded, core `/health` reports ready with the embedded torrent
sidecar, and the installed WebView contains regional provider/version-choice
handling. Read-only requests through this installed WebView confirmed:

- Regional registry contains 非凡、佚名、优质、量子、如意.
- Movie 129 returns `originalLanguage: ja`, `torrentSearchAllowed: false`.
- Movie 157336 returns `originalLanguage: en`, `torrentSearchAllowed: true`.
- TV 93405 returns `originalLanguage: ko`, `torrentSearchAllowed: false`.

The post-install screenshot shows a Korean series detail with only 选集播放
and visible episode progress. The user resumed browsing; no automated remote
key, seek or video start was issued after launch. Real source first-frame,
sustained speed and seek remain separate from installation/metadata checks.
Host direct-source availability limits are recorded in
[regional-online-direct.md](regional-online-direct.md).

APK, checksum/signature evidence, state comparison, CI results, installed
metadata and screenshot are in the sibling directory
`flick-tv-validation/20261204-preview36-117/`. The existing core-health
Config.VersionCode remains 4; signed APK identity and Android package manager
provide the installed application versionCode 38.
