# Resume-aware torrent preparation

Date: 2026-12-04.

The prepare request now carries a saved playback time using the same resume
preference/completed/end-position rules as player startup. Fresh playback still
uses TorrServer's existing head/tail preload. Resume first locates container
index metadata and, when usable, buffers the indexed region with a 1 MiB overlap
for interleaved audio/demuxer reads. The target remains half the RAM cache
(normally 32 MiB), clamped at EOF. Progress counts actual buffered bytes, not
an estimated playback percentage or fabricated completion.

MKV reads Segment-relative SeekHead, timestamp scale, video track identity and
Cues, then validates the chosen Cluster header. Ordinary MP4 reads moov,
mdhd/hdlr, stts, stss, stsc, stco/co64 and stsz; normal-rate edit lists and
composition offsets are accounted for conservatively. It selects a preceding
video sync sample. Neither format derives a byte offset from time/duration
times file size.

Only one preparation reader is active at a time: index discovery closes before
the cache-backed buffer reader opens, and that closes before ready hands off
to the player. Both read the same TorrServer RAM cache and honor cancellation.
No second HTTP stream, ffmpeg process, subtitle scanner, full-file download or
new persistent media storage is introduced. Index discovery is bounded to
16 MiB of requested metadata and 128 top-level header reads. Missing/malformed
indexes, unsupported layouts, oversized metadata, fragmented MP4 and unknown
containers retain the proven head/tail fallback. Actual torrent network bytes
also depend on torrent piece/block sizes.

The prepare card says 正在定位上次观看位置 / 正在准备继续观看 and 从 46:03 继续
for a saved 2763-second position, with Play now and Cancel still available.
The player is not opened until ready or direct-play handoff. libmpv receives
the `start` option before loadfile, avoiding a late FILE_LOADED seek that could
first request opening video. This adapter detail does not own container indexing
or cache scheduling; other players share the same Go preparation contract.

## Verification

- Root validation: Go tests, JS syntax, 197 JS behavior tests, 3 Python checks,
  whitespace and TV project contract passed.
- Adapter `go test -race -tags=nosqlite ./...`, upstream cache/utility race tests
  and adapter `go vet` passed. Upstream snapshot integrity remains unchanged.
- The existing 192 MiB local BitTorrent seed test now has a controlled MKV
  index: 120 seconds maps to a Cluster at 128 MiB. Preparation fills 127–159 MiB,
  leaves the opening 16 MiB piece absent, and retains zero Readers before a
  correct HTTP Range handoff. Existing fresh-start, eviction/refetch, slow-peer
  and no-wall-clock-deadline checks still pass. Resume index cancellation and
  Play now interrupt missing-data reads without replacing the cache.
- Parser tests cover video-vs-subtitle cues, timestamp scale, truncation,
  invalid indexes, 32/64-bit MP4 offsets, edit lists and sync/chunk selection.
  Two small self-generated H264/B-frame MKV/MP4 files match reference keyframe
  locations. Fuzzing completed over 1.3 million cases without a crash or
  exceeding the logical metadata-read budget.
- Browser fixture contract at 1280×720, Android-like mobile 960×540 and
  1920×1080 sends position 2763, shows the resume-specific messages while
  keeping the player hidden, and retains remote Right-to-Cancel and Back.
  These UI checks use controlled prepare responses; actual byte selection is
  proven separately by the seeded torrent test above.

APK compilation and native device playback are separate evidence. No local
APK build or automatic 117 remote input was performed for this implementation.
