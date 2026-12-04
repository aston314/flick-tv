# Cache-first embedded translation — 2026-12-04

## Findings and observed limits

Read-only inspection of the unchanged preview.33 on 117 found a cached selection
of Matroska track 39, matched to MPV sid 37. Its source was simplified Chinese,
target Chinese, so same-language detection correctly issued no translation calls.
At playback time 3157.583 seconds, its timeline had 665 primary cues, including
23 in the following minute and nearby cache coverage through 3332.916 seconds.
There were 279 older native gap cues and none in the following minute. This
snapshot confirms the cache adapter is running; it does not reproduce an English
translation delay or establish that every earlier subtitle came from cache.
The current session has 38 supported text tracks.

Two code paths could still undermine cache-first translation:

1. Native text could start a single-cue translation immediately, before the next
   one-second passive poll. This applied both before adapter handoff and to gap
   cues after it; the existing merge priority alone did not prioritize requests.
2. All text tracks shared the extractor's 3,000-cue store. Multi-language sources
   reached that ceiling after very few dialogue lines per track, invalidating
   discovery coverage and repeatedly re-extracting/evicting cached captions.
   Device revisions also increased repeatedly, but their count alone does not
   measure translation requests or playback stutter.

## Changes

Native original text remains visible immediately. For a torrent whose passive
adapter is pending or selected, native cues are tagged as supplements. Translation
allows up to 1.2 seconds for the next cache poll and limits native supplements to
cues starting within five playback seconds. Cached primary cues can immediately
form the existing eight-cue / 1,200-character batches across the next minute.
Repeated MPV polls do not reset a supplement's initial arrival time. A genuine
gap remains eligible after the bounded grace; unsupported containers release
that preference and retain the normal native translation horizon.

The extractor now retains the selected track's full bounded timeline. Other
tracks retain metadata and small language probes, without storing their full
captions. Their text payload can be skipped once its language is known. Inventory
requests retain probes only. A selection change rescans verified cache once,
including earlier cached blocks in an unfinished Cluster. If that prefix is
already evicted, the existing structural cursor can still continue into later
blocks. No additional torrent Reader, media request, piece priority, cache size,
MPV subtitle renderer or player-control styling is introduced.

A lack of verified future bytes can still require native supplementation; this
change cannot guarantee that translations are always ready before their cues.
Cached metadata, PGS display, successful translation persistence, same-language
skipping and exact-timestamp replacement retain their existing contracts.

## Validation

- `scripts/validate.sh`: Go packages, 201 frontend cases, three Python cases,
  JavaScript syntax, formatting and whitespace checks passed.
- `go test -race ./core/internal/passivesubs ./core/internal/server` passed.
- TV project contract passed.
- New Go fixture: 40 text tracks × 120 dialogue events. Selected track retains
  all 120 cues through 476 seconds, unused timelines remain empty, an unselected
  `und` Chinese track is still identified, unchanged scans stabilize, and
  selection can switch/rebuild from verified bytes. A separate test covers a
  switch into the cached prefix of a still-incomplete Cluster.
- Frontend regressions cover native-first startup followed by one six-cue cache
  batch, no original blackout, genuine gaps, ahead-native deferral, unchanged
  arrival deadlines, unsupported-container fallback and existing handoff cases.
- Real Chromium DOM/Overlay/Player/Translation modules passed seven checks at
  1920×1080 using simulated native/cache/provider responses, including a six-cue
  cache batch and a real missing-cue fallback. This is adapter simulation.
- 117 was inspected without remote keys, track changes, seek, pause or install.
  The revised build has not been installed or accepted on 117.
