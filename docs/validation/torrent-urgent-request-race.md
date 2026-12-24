# Early recovery of stalled playback blocks

Scope: phase two of the existing TorrServer peer-request work, following
[`torrent-seek-request-queue.md`](torrent-seek-request-queue.md). No player,
cache-size, preload-target, file-format or tail-preload changes are included.
The idea is informed by [btorrent's deadline-race design](https://github.com/nexxeln/btorrent/blob/main/docs/picker.md#different-from-libtorrent);
the implementation is an isolated Go patch to our existing pinned client.

## Eligibility and bounds

The existing strategy waits one second before allowing a duplicate request.
That timeout remains the fallback. Before it expires, another peer can help
only when all these conditions hold:

- The block belongs to the highest-priority piece an active reader needs now;
  normal downloads and readahead retain their existing policy.
- The original request is at least 250 ms old and exactly one copy is pending.
- The helper has the piece, obeys choke/Allowed-Fast and its normal request
  quota, and has returned at least two useful blocks recently. A fast burst
  older than 500 ms cannot qualify a helper.
- Recent useful-data rate, observed response time and pending request bytes
  predict that the helper can deliver at least twice as soon and save at
  least 100 ms. An unresponsive owner without usable recent samples is
  conservatively compared against the time its request has already waited.
- Fewer than four different blocks in the torrent currently have early
  backups. A block cannot receive a third early copy. The ordinary timeout
  can still recover from multiple unresponsive peers later.

The owner continues until a useful winning block arrives. The existing
receive path then cancels the other copies; already-in-flight replies still
follow the normal duplicate handling and checksum verification rules. An
early backup preserves the original timer rather than delaying fallback by
another second. Expiring history or a backwards clock reset discards stale
speed evidence.

## Runtime cost and lifecycle

Each peer keeps eight fixed recent-data buckets and timestamps for active
requests only. The torrent tracks counts by active piece and up to four
early races, rather than scanning all file pieces. At most sixteen blocked
requests per urgent piece get the extra comparison in one scheduling pass.
Ordinary readahead does not compare peer speeds.

One 100 ms timer per torrent wakes the existing peer writers while urgent
requests remain with multiple peers. It stops after requests finish, a seek
removes urgency, networking is disabled, or the torrent closes. Existing
one-second duplicate timers, cache budgets and download verification remain
in place. The existing expvar counters include `urgent duplicate requests`;
the fixture also compares received payload and useful payload bytes.

## Evidence

The loopback fixture has two ordinary TCP BitTorrent peers and generated
test bytes with normal piece verification:

1. The first peer supplies the current 64 KiB piece except its last 16 KiB
   block, which it holds for 1.5 seconds.
2. The other peer proves it can return data by supplying four readahead
   blocks, 15 ms apart. It then announces it can supply the held piece.
3. With phase one alone, the current read does not finish before an 800 ms
   deadline, despite that available helper. The owner's final request stays
   pending and the helper has finished its four warmup blocks. Allowing the
   baseline to wait longer completes the verified read in 1.026–1.029 seconds
   across three race-enabled runs.
4. With phase two, three race-enabled runs of the freshly prepared source
   completed each case's verified read in approximately 0.32 seconds.
   Exactly one 16 KiB backup request was made.
   When the owner honors Cancel, duplicate payload bytes are zero.
5. A second case deliberately delivers the old copy despite Cancel. The
   additional payload is exactly 16 KiB, it is discarded normally, and both
   peer connections remain usable.

Behavior tests cover equal-speed peers, both peers being slow, stale or
missing speed evidence, a busy helper, young requests, nonurgent pieces,
choke/Allowed-Fast, write backpressure, per-block/per-torrent bounds, request
cleanup, unchanged fallback and clock resets. The phase-one seek and existing
choke guards run alongside these cases. Full engine race tests exercise
seeded playback, cache eviction/refetch, cancellation/restart and resume.

These are controlled host results. They do not measure physical 117
buffering, wireless loss, public swarm variability or first-frame speed.
If a swarm has no faster available peer, early racing does not create more
bandwidth. Device testing should compare the same source and playback
position under the same cache/network conditions, including duplicate bytes.

## Reproduce

```sh
python3 scripts/prepare_torrserver.py
cd torrent/client-patched
GOTOOLCHAIN=go1.25.7 go test -race -run 'TestFlickUrgentRace|TestFlickSeekQueue|TestChokeGuard' -count=3 .
cd ../engine
GOTOOLCHAIN=go1.25.7 go test -race -tags=nosqlite ./...
```

The patch is `torrent/client-patches/0002-race-stalled-urgent-blocks.patch`.
Removing that patch and preparing again restores phase-one scheduling while
retaining its obsolete-request cancellation and late-copy fixes. No local
APK compilation, release publication or device installation is part of
this change.
