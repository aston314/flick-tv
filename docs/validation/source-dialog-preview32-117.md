# Resource filters and watched progress on 117 · preview.32

Date: 2026-12-04. The exact GitHub-built preview was installed with data retained.

- Tag `v0.1.3-preview.32`, source
  `6890a1422632b9173d55d459fab27b32f7182bd1`, versionCode 34.
- [GitHub Actions 47273840086](https://github.com/aston314/flick-tv/actions/runs/47273840086)
  passed Go/WebView checks, TorrServer playback contracts and Android packaging.
- Package `tv.flick.local.debug.preview117`, APK size 49,296,002 bytes.
- SHA256 `43f403e142e2db927a03b7847597211ad3ed8beaf4592c93d030443ad222b9ae`.
- Certificate SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`
  matches preview.31. Published checksums, manifest size/source/version/package,
  embedded signing certificate and required arm64 libraries were verified before
  `adb install -r`. No APK was compiled locally.

## Installed device acceptance

SHIELD Android TV, Android 11, WebView 120.0.6099.230, CSS viewport 960×540.
The app was on a resource dialog without active playback before installation.
Private state was backed up before the covering update; no data was cleared.

Twenty-seven assertions passed on the installed bundle, including native ADB
D-pad traversal across both filter rows, opening and canceling a filter chooser,
returning into resource cards, Back to episode 5, and reopening its resources.
The eight filter buttons measure 154–172 logical pixels wide and 48 high,
compared with the previous 281-pixel equal-width layout. No horizontal overflow
was present.

Using existing, unmodified history for Dexter: Resurrection S2E5:

- H264 resource: 2763.177 / 3234.048 seconds, displayed as
  `已观看 85% · 46 分钟`; fill 85.4402%.
- HEVC resource: 727.185 / 3234.048 seconds, displayed as
  `已观看 22% · 12 分钟`; fill 22.4853%.
- The five other resources showed no empty progress markers. API values matched
  the exact stored hash/file/season/episode records. Closing and reopening the
  dialog restored both markers.

Before/after state comparison confirms all 59 history entries, all 29 hidden
flags and every setting remain identical, including icons-only sidebar mode,
English subtitle preference, size 34 and translation-first order. AndroidRuntime
error logcat had no errors. Browsing the same title updated only its recent visit.

The device was left on the same S2E5 resource dialog, with both watched resources
visible. No playback was started during this UI acceptance, so native decode and
source speed are outside these checks. Exact APK, backup, screenshots, assertions
and data comparison are in sibling `flick-tv-validation/20261204-preview32/`.
