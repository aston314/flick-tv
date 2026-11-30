# Subtitle translation acceptance — 2026-11-30

Implementation: `30df975`, ASS layout correction: `cffdb2d`, native cue-time
guard: `a6ffb3a`, verified HY language correction: `da60d3a`.

## Local and browser

- Go tests and `go test -race ./...` passed; `go vet ./...` passed.
- JavaScript syntax checks and 39 Node tests passed. New cases cover cue
  mapping, batches, seek priority, cancellation, stale responses, track/target
  changes, rate-limit backoff, live text preservation, delay, bounded rolling
  cues and ASS layout refresh.
- Mock HTTP tests cover wire auth, same-device token renewal, interrupted SSE,
  content filtering, malformed marker mappings, bounded split retries, 429
  cooldown, active/queued request cancellation, restart cache reuse, cache
  expiry and both file/byte cache budgets. No live API dependency in CI.
- Real HY endpoint: eight original English dialogue lines in one request
  returned eight correctly mapped Chinese entries in 1.910 seconds. The same
  request hit the disk cache in 0.002 seconds. These are single observations,
  not guaranteed latency or sustained quota.
- Traditional Chinese batch: eight cues through the final Go adapter returned
  eight mapped entries in 2.170 seconds using `zh-TW`. The upstream plugin's
  `zh-TR` returned HTTP 400. All eight displayed target codes were accepted in
  live probes, rather than relying only on the plugin's declared language list.
- At 960×540 mobile emulation, the HTML player displayed original/translated
  text at the original cue times. Translated-only, off and bilingual switches
  changed the visible layers correctly and returned focus to the player.
- The existing download menu loaded its ASS fixture and the same adapter
  translated it. Yellow italic ASS styling survived; rebuilding the ASS track
  on layout changes moved it above the translation and controls. Updating only
  the worker's style objects had left libass's event layout cached.
- Keyboard Down/Enter traversed the translation menu and opened its target
  language list, with all focus rectangles inside the menu.

## GitHub and Android 117

Both complete workflows passed Go/UI, Rust host checks and the arm64 Android
build:

- [First translation build](https://github.com/aston314/flick-tv/actions/runs/46401995077),
  commit `30df9756beedd61a7546bd7dd2b09128a6b5cd79`.
- [Device-tested ASS-corrected build](https://github.com/aston314/flick-tv/actions/runs/46403139862),
  commit `cffdb2d9938a2b595a427e3cf5ea6e911294d539`.

The final source build is
[46405598620](https://github.com/aston314/flick-tv/actions/runs/46405598620),
commit `da60d3a` (including cue-time guard and `zh-TW` normalization).
All three jobs passed. Following the user's approval to stop the current
episode, that exact APK was installed on 117. The installed base.apk and local
CI artifact both hashed to
`1a720884fda33d240f3214406842d80dc95ccc1d8deaca1cc4cbdeb2ae39426c`.

That exact CI APK was installed as `tv.flick.local.debug.preview117`.
SHA256: `9a66b5ec2011191e4c02dd584e630920a5092abbdbb907cbf4bb22e90bb9bf73`.
Device: SHIELD Android TV, Android 11, arm64-v8a, WebView 120,
logical viewport 960×540. Original package `tv.flick.local.debug` was preserved.
Preview user state was backed up before replacing the per-run debug signature.

A generated 40-second H.264/AAC MKV with an embedded English SubRip track was
served with HTTP Range through an ADB reverse tunnel. This isolates subtitle
and playback correctness; it is not a torrent startup-speed test. DevTools
captured the actual player instance and supplied this temporary test source;
it did not replace packaged JavaScript or the translation endpoint.

- Native first-frame was true and a device screenshot showed the MPV picture
  together with WebView original and Chinese translation. Selected embedded
  track metadata reported `subrip`, `image:false`, language `eng`.
- That APK at playback 2 seconds displayed “Did you lock the front door?”
  plus “你把前门锁了吗？”. Its first real one-cue request completed in 1.402 seconds.
- On the first CI APK, pausing at 14.167 seconds exposed five buffered subtitle
  entries. Seeking to 2 seconds reprioritized four untranslated cues into one
  request, completed in 1.532 seconds, with all five ready entries thereafter.
- The actual pinned MPV JNI string getter serialized `sub-lines` as JSON.
  This confirms the embedded buffer path without adding or rebuilding JNI.
- Sequential playback exposed all 12 fixture cues. Each newly demuxed cue
  retained its original caption while translation completed, generally around
  1–1.5 seconds in this sample. A later seek exposed a brief old-original/new-
  translation pairing before the native seek callback. `a6ffb3a` fixes it by
  bounding live-original display to native cue start/end, with a regression test.

The TV's system TalkBack service caused the green accessibility rectangle and
spoken announcements. At the user's request it and its shortcut were disabled;
`dumpsys accessibility` then reported no enabled/bound services and touch
exploration false. This is a device setting, not a product focus-color change.
The user subsequently opened a real episode on 117, then explicitly approved
stopping it to install the latest build. Playback was closed through the player
cleanup path (the transfer list became empty), and current user data was backed
up and restored around the debug-signature replacement. The installed final
build displayed embedded English and traditional Chinese at playback 2 seconds;
the real one-cue request took 1.346 seconds. An eight-cue complete SRT supplied
through the existing downloaded-subtitle apply path translated in one real
request in 2.405 seconds, with all eight IDs mapped. This latter test exercises
the downloaded-subtitle path; it is not a claim of eight future native cues
being available at the beginning of a stream. Native lookahead remains limited
to already demuxed data.

With TalkBack off, actual ADB D-pad Down/OK selected translated-only display:
the primary layer became Chinese and the secondary layer cleared. The final
native screenshot has video, correctly paired English/Chinese, and no green
system rectangle. Down/OK then selected off and restored the English original.
Two actual Back presses closed the menu, then the player. The acceptance source
was closed and its tunnel removed. Test-only history/poster data was removed
while preserving the 15 remaining history entries; the preview app restarted
normally. Torrent media storage remained 8 KiB after playback cleanup.

The lookahead limit is material: with MPV's existing media-cache policy, only
already demuxed subtitles were available, sometimes only the current cue.
No full-MKV extraction or new media download/cache job was introduced. A late
embedded translation retains the original caption. Full downloaded subtitle
files can schedule the complete 60-second window. PGS remains a native image
track and is excluded from translation; no OCR or fresh PGS playback claim is
part of this test.

Temporary evidence is under `/tmp/flick-translation-117-46403139862/`, including
`embedded-bilingual.png`. The fixture sources and CDP acceptance scripts are
under `/tmp/flick-translation-fixtures/` and are not product endpoints.
Final installed evidence is under `/tmp/flick-translation-117-46405598620/`,
including `final-embedded-bilingual.png` and its smaller viewing copy.
