# Sidebar, settings and title history on 117 · preview.31

Date: 2026-12-04. The exact GitHub-built preview was installed with data retained.

- Tag: `v0.1.3-preview.31`, source
  `187755d332f62bd67f68b7c1a78ad4ff1c6c2c1e`.
- [GitHub Actions 47257282000](https://github.com/aston314/flick-tv/actions/runs/47257282000)
  passed all three jobs, including Go/WebView, TorrServer and Android packaging.
- Package `tv.flick.local.debug.preview117`, versionCode 33, replacing 32.
- APK size 49,287,897 bytes; SHA256
  `c01736fa0b922cfc06bb87e4b7936f93e5038a0f03f81bef08d5e0689b456fc0`.
- Downloaded bytes, SHA256SUMS and update manifest match. Package, source commit,
  version and persistent signing certificate match the previous installation.
- No APK was compiled locally. App files/preferences were backed up before
  `adb install -r`; no application data was cleared.

## Device evidence

SHIELD Android TV, Android 11, WebView 120.0.6099.230, viewport 960×540.
The device was asleep without active playback and was woken for acceptance.

Fourteen flow assertions passed on the installed bundle: three settings rows
without a final Save action, preserved English subtitle language and custom
size 34, icons-only width 104, centered accessible navigation icons, physical
D-pad movement through settings and back from the sidebar, fixed mode across
page changes, distinct Movie/Series markers in Recently browsed, unique posters,
full-screen title entry, restored card/order on Back, browsing deletion dialog
with Cancel focused, grouped All Media entries, and no horizontal overflow.
The delete dialog was canceled; no media or history was deleted.

The app was force-stopped and relaunched while icons-only was selected. Its
loopback origin changed from port 35789 to 35349. Icons-only and both new browse
records restored. The menu was then set back to the original expanded style
through the setting and confirmed saved. This also exercised immediate save
without a Save button.

An eight-episode detail was opened from the recent series card. Every installed
status icon measured 36×36 with SVG and a circular outline. Back restored the
same recent poster. This check observed aired episodes; the shared upcoming
clock variant was previously visually checked in the live 117 preview and is
included in this APK's unchanged episode markup.

Before/after state comparison confirms all 59 playback-history records and all
29 hidden-media flags are unchanged. Every prior preference is identical,
including English subtitles, size 34, translation-first order and playback
defaults. Only the new expanded sidebar preference, title associations and two
visited-title records were added. Screenshots of settings, grouped media and
recent posters were captured; AndroidRuntime error logcat contained no errors.

No movie playback was started during this UI acceptance. Native decode/source
speed are outside this update's verification. The application is left on
My Library → Recently browsed, with the expanded sidebar.

Exact APK, backup and device evidence are in sibling
`flick-tv-validation/20261204-preview31/`.
