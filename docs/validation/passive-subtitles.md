# Passive cache subtitle validation — 2026-12-01

This change uses TorrServer MatriX.152 at
`cfefc6c99699471d96d781fe3a3e30f300fc56a5`. Build preparation verifies all 76
pristine files before applying the new isolated cache patch.

## Verified locally

- Cache race tests: verified-only reads, unverified/missing/evicted pieces,
  multiple pieces, file-relative clipping, short final piece, disk read-only
  backend, invalid/overflow bounds, concurrent eviction and cache closure.
  Passive reads do not change Accessed or register Readers.
- Actual local BitTorrent transfer: the existing 192 MiB seed / 64 MiB cache
  integration test now reads the cache HTTP APIs. Reader count, received-byte
  count and cache piece state/priority remain unchanged during cache-only
  requests. Misses do not fetch data. Old session tokens are rejected; querying
  inactive torrents does not activate them. Existing eviction/refetch, preload,
  direct play and cancellation tests still pass.
- Pure Go parser: every possible cut across a sample Cluster/header/BlockGroup,
  missing bytes later arriving, eviction between range and read, unknown-size
  Cluster, retained metadata after header eviction, forward seek prioritization,
  simultaneous cues, ASS text, false magic, unsupported compression and lacing.
- An independently muxed FFmpeg fixture is compared against ffprobe packet PTS
  and duration. All three cue intervals agree to six decimal places.
- Core HTTP service: only `/cache/ranges` and `/cache/read` are requested.
  Redirects into media routes and short binary responses are rejected. Reopened
  sessions do not retain old cues, duplicate scans are throttled and stale
  cleanup does not clear newer sessions.
- UI tests cover source/track generation guards, independent cache track IDs,
  preserving native PGS, original cue delivery into the existing batch
  translator, ASS styles and exact cue times.

Commands:

```sh
python3 scripts/prepare_torrserver.py
scripts/validate.sh
go test -race ./core/internal/passivesubs ./core/internal/server
cd torrent/engine
go test -race -tags=nosqlite ./...
go test -race -tags=nosqlite server/torr/storage/torrstor server/torr/utils
```

## Browser evidence

A temporary loopback cache fixture served the 3,887-byte generated MKV in
`core/internal/passivesubs/testdata`. The production Go subtitle service and
WebView scripts were used; no MPV bridge or media reader was available.

- Go discovered UTF8 track 2 and ASS track 3, with three cues on each track.
- UTF8 original rendering at 2.5 seconds showed both overlapping lines.
- Returned intervals: `[1.125,3.750]`, `[2.000,4.500]`, `[8.250,9.999]`.
- ASS CodecPrivate was 581 bytes. The libass worker reached ready and rendered
  9,395 nontransparent canvas pixels, while exact original cue times remained
  unchanged in the text model.
- The existing translator produced one three-cue request for English→Chinese.
  This browser test used deterministic translated responses to verify batching
  and bilingual rendering; it did not retest the external translation provider.

This browser test validates the independent service/rendering connection with
a deterministic cache fixture. The separate seeded test validates actual
BitTorrent cache isolation. This change has not yet been built into an APK or
tested on 117, and no device playback/translation speed claim is made.

## Bounded fragments follow-up

The original parser retained structural cursors but dropped raw incomplete text
at the end of each scan. New tests reproduced missing subtitles when the left
half was evicted before the right half arrived. That case is now fixed using a
separate bounded fragment store. No TorrServer/upstream patch changed.

Additional race-checked tests cover:

- Every byte cut through a Cluster ID, size, timestamp, BlockGroup, subtitle
  payload and duration, with the entire left range removed before the next poll.
- UTF8 and ASS Unicode split inside multibyte characters; eight-byte EBML sizes;
  SimpleBlock with DefaultDuration and BlockGroup incremental duration parsing.
- Both outside fragments arrive first, disappear, then an overlapping middle
  range completes the same subtitle without reading evicted bytes.
- Essential metadata split with its prefix evicted; duplicate reads and overlap
  merging; TTL expiry followed by a successful refetch; LRU/global byte limits;
  immutable owned allocations and fragment cleanup.
- A 16 MiB video block in a sparse Cluster is skipped without retaining its
  payload. Pending peak is logged by `TestLargeClusterDoesNotRetainVideoPayload`.
  The local sample retained **58 bytes** at peak and released them to zero.
  This tests memory isolation, not 4K decoding performance.
- The real core HTTP handler parses the committed MKV fixture over two cache
  polls. The fixture cache rejects every read outside the current verified
  ranges. All three cues, including the split first cue, survive prefix eviction
  with exact original timestamps.
- API diagnostics expose bounded pending payload/peak/expiry/eviction counters;
  a changed cache generation starts with empty pending memory and counters.

Current limits are 2 MiB total retained payload, 128 KiB per allocation,
1,024 fragments and 60 seconds without progress. Those limits intentionally
allow old pending data to expire; no unconditional lossless guarantee is made
when bytes are never observed, expire or are evicted before completion.

Compressed Matroska and MP4 support remain deferred. Existing WebView and
translation contracts are unchanged. Android/117 verification remains pending.
