# Subtitle reserves on 117 · preview.35

Date: 2026-12-04. Exact GitHub-built APK installed over preview.34.

- Tag `v0.1.3-preview.35`, source
  `c8804b019f0499b7f6741a6b8c1d28f1209877c8`, versionCode **37**.
- [GitHub Actions 47323246840](https://github.com/aston314/flick-tv/actions/runs/47323246840)
  passed Go/WebView, pinned TorrServer race/seeded playback contracts and Android
  compilation/package jobs. No local Android build.
- APK: 49,347,808 bytes; SHA256
  `8df23b0fc42b8ab1160706f72f7d696190ff6eef96af93ebf33afdb811a67b98`.
- Package `tv.flick.local.debug.preview117`; signer SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  Checksums, manifest, source commit, minimum SDK, arm64 libraries and equality
  with the installed certificate were checked. Android apksig independently
  reported `APK_SIGNATURE_VERIFIED=true` before `adb install -r` succeeded.

Device: SHIELD Android TV / Android 11 / WebView 120.0.6099.230 / CSS 960×540.
The old APK and state were backed up. No active player item existed at the
pre-install check. Stopped-app and post-install state compare equal for
settings, all 63 history entries, 27 watched entries, 29 hidden flags and watched
schema. Core readiness and the embedded TorrServer capability passed. The new
stream transport, dual lanes, reserve scheduling, per-cue retries and confirmed
delivery methods were present in the installed WebView.

The core health route retains its existing hardcoded Config.VersionCode 4;
Android package manager and the verified signed APK supply versionCode 37.

## Installed-device translation probe

A separate controller sent 48 self-written English cues through the device
WebView → installed Go → real HY. It used a synthetic advancing playback clock,
starting the first cue at ten seconds, and never rendered over or issued a
command to the user's video. The controller closed and its diagnostic global
was removed afterward.

- 48/48 translated in 21.820 seconds; all 48 received before their cue starts.
- First urgent closed cue: 874 ms, request finished at 1,447 ms.
- One urgent batch (two cues) and six background batches (8/8/8/8/8/6 cues).
  Background single-cue batches: zero; provider errors: zero.
- The urgent and first background requests started 2 ms apart; urgent completed
  while background remained active until 5,635 ms.
- All 48 cue callbacks observed XHR readyState 3, before onload. This directly
  verifies incremental delivery in this installed WebView rather than inferring
  it from host-browser behavior.
- Delivery lead ranged from 9.180 to 223.431 seconds; none arrived during or
  after its cue. This is a short controlled text probe, not a full-film caption
  rendering rate, real embedded extraction test or guarantee under provider
  outages, rate limits or immediate seeks.

The user resumed interaction during read-only inspection. The screenshot shows
resume preparation at 92:09 with Play now and Cancel. No remote key, seek,
subtitle change or automated video start followed the app launch.

APK, state comparison, signed identity, CI results, screenshot and sanitized
per-request/lead statistics are in sibling
`flick-tv-validation/20261204-preview35/`. Full-film playback acceptance remains
separate from this installation and installed translation-chain check.
