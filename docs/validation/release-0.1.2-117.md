# 0.1.2 preview on SHIELD 117 — 2026-12-01

Built and published [v0.1.2-preview.1](https://github.com/aston314/flick-tv/releases/tag/v0.1.2-preview.1)
from main commit `dc4832b791bf538414aa661116f002f08cdb03e9`, then installed
those exact bytes on the physical TV. [Actions 46551811763](https://github.com/aston314/flick-tv/actions/runs/46551811763)
passed Go/WebView checks, 91 frontend tests, preview packaging validation,
TorrServer seeded/race contracts, Java compilation, Android arm64 compilation,
APK identity/signature checks and publication. The first attempt failed on
Gradle dependency resolution; rerunning the failed job succeeded without a
source change. Android/native compilation took place only on GitHub.

## Installed identity and data preservation

- Package `tv.flick.local.debug.preview117`, versionCode **3**, versionName
  `0.1.2-debug-117`; SHIELD Android TV, Android 11, arm64-v8a,
  WebView `120.0.6099.230`.
- APK `flick-tv-0.1.2-preview117-arm64-v8a.apk`, **44,380,849 bytes**.
- Release/download/installed APK SHA256:
  `af1a5697bdddeaef5ab9d668d7aede9708734cc190e7c5de57421d2808320fb9`.
- Persistent signing certificate SHA256:
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.

The downloaded manifest and APK agreed on size, checksum, source commit,
package, version and ABI. Local apksig verification also passed. `adb install -r`
upgraded 0.1.1 successfully. State and torrent-library JSON compared equal to the
pre-update backup before any acceptance playback. The installed APK was read
back from the device and its checksum matched the published file.

## Embedded subtitles and genuine translation

Used an authored two-episode MKV fixture distributed over real LAN BitTorrent,
not an HTTP media relay or mocked API response. Each episode was 39,279,186
bytes, 180 seconds, H.264/AAC, with 36 English SRT cues and a styled ASS track.
The ASS track intentionally used legacy language `fre` and title `SDH` to test
language normalization; its authored dialogue was English. This fixture tests
the pipeline and is not evidence of public-swarm startup speed.

The installed UI entered preparation before presenting the native player.
Actual native texture frames and physical screenshots confirmed playback.
Observed the APK's production controllers/requests through WebView debugging;
no assets, response bodies, cache readiness conditions or media were replaced.

- The independent Go parser listed `英语 [默认] [SRT]` and
  `法语 [SDH] [ASS]`, retaining canonical language, raw code, codec, flags and
  ASS CodecPrivate. Selecting SRT exposed all 36 cues from verified cached bytes.
- Real translation requests returned `cached:false, persistent:true` in batches
  of up to eight cues. At 32 seconds the TV displayed the original
  “First we need to prepare the subtitles.” with “首先得准备字幕。”.
  Nineteen successful SRT cues were stored in the first journal snapshot.
- The active transfer still had **one media reader** while extraction and
  translation were enabled. Subtitle requests used the passive/archive APIs;
  no ffmpeg process or second media stream was introduced.
- Back stopped playback. Overlay/translator references became null; old track
  arrays and queue emptied; all transfer cache bytes and reader counts became 0.
- After force-stopping and relaunching the app/core, the same episode discovered
  and selected saved track 3. Archive responses restored **19 original/translated
  cues**. Enabling bilingual display at the saved 32-second passage displayed the
  same translation with **zero `/api/subtitles/translate` requests** in that new
  session up to and including the cache-reuse check. Later selecting a different
  track correctly generated independent translation work.
- Selecting ASS exposed 36 cues with raw ASS packets. A physical screenshot at
  12 seconds showed the original yellow, outlined ASS text and its Chinese
  translation in the WebView overlay. The track's successes used a separate
  `file 0 / track 4 / zh` journal.
- Actual ADB remote Enter on the focused **下一集** control prepared and played
  episode 2. The retained old translator object had empty document/cues/results
  and null cache/pending request; the old overlay's original index was empty.
  The new document used `file 1 / track 3`, initially with no results from
  episode 1. Its own translation then succeeded and used a third journal file.
  Only one media reader was active. Back returned all cache/readers to 0 again.

The temporary seeder initially limited repeated inbound connections from the
same device. Disabling that limiter on the test seeder allowed repeated cold
sessions; the APK's connection/cache configuration was not changed.

## Public torrent playback and seeking

Separately opened the saved public Sintel torrent
`08ada5a7a6183aae1e09d831df6748d566095a10`, file index 5,
129,241,752 bytes, duration 888.064 seconds. The LAN seeder was stopped;
this source used public peers, with up to 25 connected.

In this network sample, selected **立即播放** at **56.9701%** preparation
(19,115,984 / 33,554,432 bytes). Player presentation followed about 0.54 seconds
later; the first actual native texture frame arrived **26.871 seconds after the
click**. Physical screenshots showed the Sintel opening and its 1024×436 video.
This does not reproduce a guaranteed 14–18-second magnet-to-picture claim.

Absolute seek to 120 seconds cleared its pending state and the clock continued.
A screenshot near 149 seconds was almost black, so it was not accepted as visual
seek evidence. Reopened the public torrent and checked explicit seeks around
122 and 160 seconds: screenshots showed different corresponding Sintel scenes,
with native position, timeline and pause state agreeing. Seeking back to 149.5
again showed a dark frame, then seeking to 160 showed the scene normally;
persistent black output was not reproduced.

Both public sessions exited through actual remote Back to the library. Cache
bytes and reader counts returned to zero. No complete media file accumulated:
the private `torrent-downloads` directory remained **8 KiB** throughout fixture
playback, translation, episode switching, public playback and seeking.

## Scope and final state

The 50 MiB / 30-day subtitle-journal eviction limits and corruption/concurrency
cases are covered by the automated tests; this device check did not deliberately
fill its disk with subtitle data. The three temporary journals occupied only a
few KiB each. RSS samples were recorded separately: after episode switching the
app was about 323 MiB, TorrServer 110 MiB and core 39 MiB; a later public-session
stop sample retained more TorrServer RSS. Cache target/live-byte counts do not
constitute an RSS hard limit, and this is not a multi-hour memory-leak test.

Restored the original settings/history and torrent-library files byte for byte
after the tests, removed only fixture-owned journals/posters and stopped the
LAN seeder. Relaunch showed **18 original library items, 0 active torrents,
0 cache bytes, 0 readers and no player**. The preview APK remains installed and
ready on the main page. The separate original application package was preserved.

Private rollback APK/data remain outside the public repository. Runtime request
evidence, screenshots, journal samples and sanitized app logs are under
`/tmp/flick012-device/`. Cross-device synchronization, MP4 embedded-subtitle
extraction, new PGS translation and long-duration stability are not claimed by
this acceptance run.
