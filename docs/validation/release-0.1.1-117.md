# 0.1.1 preview release on SHIELD 117 — 2026-12-01

Published [v0.1.1-preview.1](https://github.com/aston314/flick-tv/releases/tag/v0.1.1-preview.1)
from main commit `f396f447f77a2ba1067dbfb397dd7249cde2bec8`.
[GitHub Actions 46530454616](https://github.com/aston314/flick-tv/actions/runs/46530454616)
passed Go/WebView checks, 72 Node cases, Python preview packaging validation,
TorrServer race/seeded cache contracts, Java compilation and Android arm64 build.
Apksigner and badging checks verified the persistent preview certificate,
package, minimum SDK, version and ABI before publishing.

- Package: `tv.flick.local.debug.preview117`, versionCode **2**, versionName
  `0.1.1-debug-117`.
- APK: `flick-tv-0.1.1-preview117-arm64-v8a.apk`, **43,256,102 bytes**.
- Published/downloaded/installed APK SHA256:
  `f9788a59f0663b13d7e7040cf50a71c9d820e78e197ae1644fa3aa068fb290fc`.
- Persistent preview certificate SHA256:
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
- Hardware: SHIELD Android TV, Android 11, arm64-v8a, WebView
  `120.0.6099.230`, physical output 3840×2160 with Android override 1920×1080.

The user explicitly resumed device installation/control for this update.
The old 0.1.0 runner-generated signature could not be upgraded directly:
`adb install -r` returned `INSTALL_FAILED_UPDATE_INCOMPATIBLE`. Before replacement,
the old APK and complete private files/preferences were backed up outside the
repository. After installing the fixed-key APK, the backup was restored and
its state JSON compared for equality: **28 history entries, 18 torrent library
entries and all eight settings fields** survived. The original package
`tv.flick.local.debug` was preserved. Future fixed-key previews can upgrade
the preview package normally.

## Real public torrent playback

Used the saved public Sintel magnet
`08ada5a7a6183aae1e09d831df6748d566095a10`, file index 5, 129.2 MB,
duration 888.064 seconds. Resume was temporarily disabled only in page memory
to test startup from zero. No local video fixture, host media proxy, or seeded
LAN peer was used. Debug instrumentation observed the installed classes and
their events; it did not replace the APK assets, preparation state, API
responses, native engine, or startup readiness condition.

- The normal UI/library open entered preparation and created no native player
  beforehand. The **立即播放** button was left untouched for this run.
- Preparation progressed with public peers (up to the configured 25) and
  finished **71.204 seconds** after source selection in this network sample.
  The final visible sample was **99.9765%**, 33,546,548 / 33,554,432 bytes.
  Ready triggered player presentation **8 ms** later, without a forced 100%
  repaint. First native texture frame arrived **1.876 seconds** after ready.
  This is sample latency, not a claim of guaranteed or upstream-advertised speed.
- The native player reported `firstFrame=true`, 1024×436 video, playing state,
  increasing time, and no cache pause. Physical screenshots showed actual
  Sintel scenes, with controls auto-hidden after interaction stopped.
- Absolute seeks to 120 and 600 seconds returned to playback. The far seek
  requested the later part of the file; screenshots showed the corresponding
  scene, rather than treating the changed audio clock as sufficient evidence.
- Two actual ADB D-pad Right key presses while the timeline was focused and
  playback paused advanced by two configured 10-second steps. At 635.333
  seconds, slider 715/1000 and display `10:35` agreed; pending seek cleared and
  focus stayed on `player-seek`.
- A synthetic pointer scrub through the installed WebView previewed 666.048
  seconds while actual playback stayed at 635.333 and emitted zero commands.
  Pointer release sent exactly one native seek, removed document handlers,
  and reached 666.083 seconds. This is device DOM/MPV integration coverage,
  not a claim of a physical touchscreen drag on the TV.
- After resuming at 666 seconds, playback continued through 760 seconds with
  regular clock events and no cache-pause event in that observation window.
- A second cold session chose **立即播放** at 26.4037% (8,859,600 bytes).
  The same session entered the native player, with a first texture frame
  **6.412 seconds** after the click and normal playback thereafter. This is
  a separate run from the default automatic-start measurement above.
- Actual remote Back returned to the library; active torrents, cache bytes and
  reader counts all returned to zero. Pre-test settings/history were restored
  after acceptance playback so the user's saved Sintel position was retained.
- Relaunching the installed app left all torrent entries paused, with zero
  active cache/readers and no player. Original settings/history still compared
  equal after restart, and the media directory stayed at 8 KiB. The application
  was left ready on its main page for the user.

## Volume, subtitles and storage

- Installed volume range computed `position:absolute`, `box-shadow:none`,
  rounded wrapper radius 12px and focused wrapper state. Actual ADB Left
  changed 100 to 99, percentage to `99%`, and native-reported volume to 99;
  focus stayed on `menu-volume`. Volume was restored to 100 afterward.
- A temporary traditional Chinese SRT supplied through the existing subtitle
  entry point stayed original once in translated-only mode, target simplified
  Chinese. The real request adapter was wrapped to count calls (not replaced):
  **zero translation requests**, effective overlay mode `off`, chosen mode
  `translated`, empty secondary caption, and status
  `当前字幕已是中文，无需翻译`. The removed provider/API-key hint was absent.
  The test captions were cleared afterward.
- The active torrent reported `cacheMode:ram`, cache target 67,108,864 bytes,
  one player reader, and cache fill around 64 MiB (one sample 67,239,936 bytes).
  This is the cache target, not an RSS hard cap.
- Before playback and after preparation/seeking, private directories remained
  `core-state` 1192 KiB, `torrserver-state` 1116 KiB, `torrent-downloads` 8 KiB.
  No complete media file accumulated on disk during these checks. This is
  a short acceptance run, not a multi-hour stability measurement.

Private evidence, rollback APK/data and signing backup are outside the public
repository. Runtime acceptance JSON/screenshots are under `/tmp/flick-011-device/`;
the final validated release remains downloadable from GitHub.
