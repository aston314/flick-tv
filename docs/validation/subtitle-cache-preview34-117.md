# Cache subtitle priority and indexed resumes on 117 · preview.34

Date: 2026-12-04. Installed the exact GitHub-built APK over preview.33.

- Tag `v0.1.3-preview.34`, source
  `41ab117019811e4e29c46635b04f30b2e11f7fcd`, Android versionCode **36**.
- [GitHub Actions 47303447680](https://github.com/aston314/flick-tv/actions/runs/47303447680)
  passed Go/WebView, seeded TorrServer contracts and Android compile/package jobs.
- APK 49,323,644 bytes, SHA256
  `421ed023fc573b7e39e607ff554b26b7b5b1f2c46995c9d0190fe6758745c86a`.
- Certificate SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`;
  package `tv.flick.local.debug.preview117`. Release checksums, source, Android
  manifest, arm64 libraries and equality with the installed signer's certificate
  were verified before `adb install -r`. No local Android build.

Device: SHIELD Android TV / Android 11 / WebView 120.0.6099.230 / CSS 960×540.
Existing APK and core state were backed up. At the final pre-install check the
player had no active item. The stopped-app snapshot and startup snapshot have
identical settings, all 61 history entries, 26 watched entries, 29 hidden flags
and watched schema. The app was relaunched normally; core health and TorrServer
readiness passed, and the new translation-priority scripts were present.

Android package manager and signed APK report versionCode 36. The core health
endpoint still reports legacy hardcoded Config.VersionCode 4; this field is not
used as APK identity evidence. That existing metadata discrepancy was observed
without altering this installed release.

The user resumed interaction during read-only startup inspection. The captured
screen shows the new continue-watching preparation at **106:44**, 40% / 13 MiB
of 32 MiB, with both Play now and Cancel available. No additional remote keys,
track changes, seeks or automated media playback were issued after launch.
This screen confirms the resume preparation UI; it does not establish the
resolved container byte offset, first-frame success or translated subtitle timing.
Those still require playback acceptance, separate from installation/startup.

APK, checksums, signature/manifest checks, state snapshots, comparison and
screenshots are in sibling `flick-tv-validation/20261204-preview34/`.
