# Embedded TorrServer engine

The active torrent engine is TorrServer **MatriX.152**, commit
`cfefc6c99699471d96d781fe3a3e30f300fc56a5` (2026-11-27):
https://github.com/yourok/TorrServer/tree/cfefc6c99699471d96d781fe3a3e30f300fc56a5

`upstream/` is a byte-identical subset of that revision: torrent/cache/reader,
settings, parsing, logging and their dependencies/tests, original go.mod/go.sum
and GPL-3.0 license. `upstream-files.json` records SHA256 for every imported
file. Run `python3 scripts/prepare_torrserver.py` before building. This verifies the
pristine subset, copies it to ignored `patched/`, then applies
the recorded `patches/*.patch` files. The first patch synchronizes
piece metadata, cache accounting, reader position/lifecycle and speed timestamps;
it does not replace upstream eviction or read scheduling. A real seeded
eviction/refetch test runs with Go race detection. The second patch adds context
cancellation, progress and explicit error returns to upstream Preload, keeps its
direct file readers and unconditional responsive reads, and completes the final
short read. Optional ffprobe is skipped because
the app uses libmpv. To update,
replace the same source directories from a reviewed revision, regenerate the
manifest, update the revision constant and rerun upstream plus adapter tests.
Retain TorrServer's pinned `tsynik/torrent` and `tsynik/upnp` dependencies.
`client-upstream.json` pins `tsynik/torrent v1.2.34` and its Go module content
checksum. Preparation verifies and extracts that archive to ignored
`client-patched/`, then applies `client-patches/`; it never edits the global Go
module cache. The engine and the sixth TorrServer patch select that same local
module. `tsynik/upnp` remains the original remote replacement.

The third patch adds strictly passive verified-cache range/copy methods and
tests. Our adapter exposes `/cache/ranges` and `/cache/read` for an existing
active session, without creating Readers or changing priorities/LRU. The
independent Go subtitle service consumes only those routes. See
[`docs/passive-subtitles.md`](../docs/passive-subtitles.md) for API contracts,
format limits and validation.

The fourth patch publishes the torrent's cache pointer atomically after cache
association. Metadata readiness and the periodic expiration/readahead watcher
can otherwise read/write that pointer concurrently. It retains the upstream
cache object and scheduling policy, and skips readahead while no cache has
been published. The seeded playback race test exercises this startup boundary.

The fifth patch exposes the existing download-rate counter under its existing
lock. The player's `/v1/torrents/{hash}/stats?index=N` endpoint reads only the
active selected file's size and that counter. It does not enumerate pieces,
files or cache ranges, open readers, activate torrents, or change priorities.
The UI samples it at most once per second while the playback controls are
visible. Forward buffer time comes from the player, not total torrent/cache
bytes; unavailable buffer measurements remain unknown.

The client patch retires pending peer requests whose effective piece priority
has become None. The peer writer does this after priority changes and before
refilling its queue, so a seek is not held behind abandoned requests to a
stalled peer. Pieces still needed by another reader remain in flight. Cancel
uses the existing request/timer accounting and counts each issued copy so
late replies after cancellation/re-request do not disconnect the peer.
Verification, cache size, prebuffer target and duplicate-request timing
are unchanged. Message-buffer backpressure pauses cancellation normally.
See [`docs/validation/torrent-seek-request-queue.md`](../docs/validation/torrent-seek-request-queue.md)
for the deterministic before/after evidence and device limitations.

The second client patch allows a bounded early backup for the piece an active
reader needs now. It compares recent useful-data rates, response times and
pending queues, after a 250 ms minimum age; the helper must have at least two
recent samples and predict at least a 2x / 100 ms improvement. Readahead keeps
the original timeout policy. At most four blocks per torrent can have early
backups, with one early backup per block. The existing one-second timeout is
not postponed, and a winning block cancels other copies via the normal path.
One 100 ms timer runs only while urgent requests are active with multiple
peers. See [`docs/validation/torrent-urgent-request-race.md`](../docs/validation/torrent-urgent-request-race.md).

The third client patch temporarily limits new readahead requests on a proven
helper while another peer holds a stalled current block. The limit preserves
roughly two observed response times of queued data, plus two blocks; urgent
requests retain the normal quota and may use a newly freed slot before the
ordinary half-full refill threshold. Existing useful requests are left in
flight. Single-peer downloads, peers without a clear recent advantage and
ordinary downloads keep their existing policy. See
[`docs/validation/torrent-urgent-queue-reservation.md`](../docs/validation/torrent-urgent-queue-reservation.md)
for controlled before/after timing and throughput checks.

The seventh TorrServer patch adds an optional head/tail preload timing observer.
The engine writes one small summary at completion or cancellation, distinguishing
a completed head waiting for tail data from head-bound delay. It changes no read
layout or completion policy. See
[`docs/validation/torrent-preload-head-tail-timing.md`](../docs/validation/torrent-preload-head-tail-timing.md)
for the controlled evidence and the outstanding physical-device measurement.

The eighth patch explicitly releases RAM backing arrays on cache close, even when
an upstream peer or hashing worker still holds a PieceImpl reference. Late writes
on a closed RAM piece return `io.ErrClosedPipe` instead of allocating again.
The close path releases storage only, without priority/completion callbacks into
the torrent client while it holds its own locks. Android transfer process launch
also requests immediate heap-page reclamation (`GODEBUG=madvdontneed=1`) only
for that process. Active eviction, readahead, prebuffer targets, and the
30-second idle policy are unchanged. A deterministic
regression holds a 4 MiB piece reference across close and races late writes with
close. See [`docs/validation/torrent-close-ram-reclaim.md`](../docs/validation/torrent-close-ram-reclaim.md).

`engine/` is our app adapter. It starts `torr.NewBTS` directly, serves the
existing Flick `/v1` contract on a random **127.0.0.1** port, and delegates media
requests to upstream `Torrent.Stream`. The full TorrServer web interface, remote
API, Telegram, DLNA, mDNS and filesystem servers are not started. Public
BitTorrent discovery still runs; UPnP and LAN service advertising are disabled.

Playback policy:

- 64 MiB **RAM cache target** per active torrent; disk media storage disabled.
- One active media torrent. Switching cancels its HTTP readers before dropping it.
- Player streaming uses verified-piece reads (`ResponsiveMode=false`), Range/seek,
  priority scheduling and eviction/refetch. No custom piece-cache implementation.
- Prebuffering retains upstream's separate policy: direct `file.NewReader()`
  readers with `SetResponsive()`, receiving available chunks before a complete
  piece has finished verification. The player-stream setting does not change it.
- Before playback the app shows the real upstream head/tail prebuffer progress
  (50% of cache, normally 32 MiB). Completion automatically opens HTML/libmpv.
  The completion state alone triggers entry, independently of the displayed
  percentage. Byte progress is never synthesized or forced to 100%; a ready
  response goes directly to playback without a final progress repaint. This
  does not lower the actual preload target or introduce an early-start heuristic.
  “Play now” cancels only the preload readers, keeps the cache and hands the same
  session to the player immediately; it never fabricates 100% progress.
- Resume preparation receives the same saved time/policy as the player. The
  app adapter reads MKV SeekHead/Info/Tracks/Cues or ordinary MP4 moov sample
  tables to locate a preceding video random-access point. It then warms the
  existing cache from that region with a 1 MiB overlap, instead of filling the
  opening video again. Index discovery and prebuffer readers run sequentially
  and close before the player starts; no HTTP extractor or background scan is
  created. Metadata reads are bounded to 16 MiB and 128 element/box headers.
  There is no time/file-size ratio estimate. Unsupported/missing indexes,
  fragmented MP4 and oversized indexes use the established head/tail fallback;
  Play now and cancellation work during index discovery too. All logic is in
  the adapter; the pinned upstream cache/scheduler and source snapshot remain
  unchanged. libmpv receives its start time before loadfile so demuxing can seek
  directly, while HTML applies its initial seek on loadedmetadata.
- Preparing has no fixed total timeout, matching upstream. Slow sources keep
  buffering until completion, explicit cancellation or direct play. A short HTTP
  control-request timeout is separate from the background preparation lifetime.
  Request IDs prevent old polls/cancels from changing a newer source.
- Resolve reads metadata only; selecting videos saves metadata, no `DownloadAll`.
- Library filenames, original metainfo indices, specs and selection persist in
  `library.json`. Restart loads only that metadata, never starts a torrent job.
- Replaying a library item lazily recreates its session. Stop cancels readers and
  drops media storage; app exit and parent death also stop the engine.
- Upstream eviction is asynchronous and protects active reader/file header/tail
  windows: 64 MiB is not a whole-process RSS cap. Go GC target is cache+96 MiB;
  native MPV/WebView memory is additional. Device RSS must be measured.

The previous `rust/` engine is retained only for rollback/reference and is no
longer built, launched or packaged. Original-index identities keep existing
app history keys compatible. Old Rust session files are not imported or resumed.

Build/test the host adapter:

```sh
python3 scripts/prepare_torrserver.py
cd torrent/client-patched
go test -race -run 'TestFlickSeekQueue|TestFlickUrgentRace|TestFlickUrgentQueue|TestChokeGuard' .
cd ../engine
go test -race -tags=nosqlite ./...
go test -race -tags=nosqlite server/torr/storage/torrstor server/torr/utils
go build -tags=nosqlite -o /tmp/flick-torrserver .
```

Android binaries are built only by GitHub Actions with NDK, CGO and PIE, and
packaged as `libflicktv-torrserver.so`. As in upstream build-all.sh, the Android
linker uses `-checklinkname=0` for anet's Android network-interface compatibility. `scripts/preview.sh real` runs the same
adapter locally for browser verification.

## Distribution and source

The embedded TorrServer code is GPL-3.0; see [LICENSE](upstream/LICENSE).
The accompanying engine adapter and imported source are distributed under
GPL-3.0 as well. Distribute the corresponding source at the exact APK commit,
including these sources, Go module locks, scripts, Java integration and build
workflow. Preserve upstream attribution and license when redistributing APKs.
The public source repository is https://github.com/aston314/flick-tv .
