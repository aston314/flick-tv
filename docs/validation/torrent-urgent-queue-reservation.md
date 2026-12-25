# Reserve peer capacity for stalled playback reads

This is the third isolated patch to the pinned torrent client, following
[obsolete-request cancellation](torrent-seek-request-queue.md) and
[bounded early backups](torrent-urgent-request-race.md). It changes request
scheduling only. Cache size, head/tail prebuffering, playback controls and
normal piece verification are unchanged.

## Policy

Early backups alone cannot help if a useful peer's queue stays occupied with
readahead. During a stalled current read, a qualified helper temporarily stops
replenishing that lower-priority work. Existing useful requests remain in flight.

- Only strategy 3 with multiple peers is eligible. A lone peer keeps its full
  normal request quota.
- A current block must have one pending owner, wait at least 250 ms and qualify
  for the existing early-backup policy. The helper must have the piece, obey
  choke/Allowed-Fast, have recent useful responses, and predict at least a 2x
  and 100 ms advantage after its queue drains to the proposed limit.
- The temporary background limit pipelines about two recently observed
  response times of data, plus two blocks. It remains below the normal request
  quota so urgent work can use a free slot. The response estimate includes peer
  service time; it is not a separate network RTT measurement.
- Current-piece requests retain the normal quota. A newly freed slot may serve
  them before the usual half-full refill threshold. Lower-priority requests
  respect the temporary limit.
- Completion, cancellation or a priority change removes that block's eligibility
  on the next writer pass. Loss of recent speed evidence, no clear advantage or
  a full early-backup budget also restores normal replenishment.
- Useful requests are not cancelled, restarted or duplicated by the queue
  limit itself. The established early-backup bounds and one-second fallback
  are retained.

The implementation reuses the existing request maps, fixed recent-data history
and 100 ms urgent retry timer. It adds no timers, retained per-block history or
media buffers. Reservation checks consider active requested pieces and at most
16 missing-block candidates per writer pass. The existing expvar map gains
`urgent queue reservations`, counting writer passes using a reduced limit.

## Controlled comparison

Two real loopback BitTorrent TCP peers serve 2 MiB of generated fixture data
with ordinary piece verification. One peer holds the current 64 KiB piece's
last 16 KiB block for 1.5 seconds. The other serves useful readahead serially,
15 ms per block, then announces it can supply that held piece. Unlike the
previous early-backup fixture, the helper has enough readahead to remain busy
throughout the stall. After the current gap clears, the reader finishes the
whole file so the comparison includes total useful throughput.

The same final fixture was run three times with the race detector on each
client (Go 1.25.7, macOS arm64):

| Scenario / measure | Phase two | With queue reservation |
| --- | --- | --- |
| Busy helper: current gap | 1.001–1.010 s | 0.536–0.538 s |
| Busy helper: whole 2 MiB file | 2.020–2.038 s | 2.023–2.026 s |
| Steady two peers: whole file | 1.997–2.010 s | 2.001–2.013 s |
| Steady one peer: whole file | 2.076–2.086 s | 2.070–2.086 s |
| Duplicate payload | 0 bytes | 0 bytes |

The current read resumes about 0.47 seconds sooner in this fixture. Whole-file
time remains comparable. The apparent speed of *only the remaining reads*
cannot be compared directly: phase two has cached more background data while
the current piece was stalled. Total verified file bytes/time is the relevant
throughput comparison.

The stalled phase-two case fails the new 900 ms current-gap regression check;
both steady cases pass on both clients. The new client passes all three cases.
These host results do not establish first-frame or buffering gains on 117,
wireless networks or public swarms. A swarm still needs a useful available
helper; this policy does not create bandwidth or bypass piece verification.

## Regression coverage and reproduction

Behavior tests cover preserving useful requests and their accounting, draining
readahead, using a newly freed slot above the old low-water threshold, normal
refill after recovery, single-peer and non-streaming policies, fresh/old/missing
speed evidence, young requests, equal peers, missing pieces, closed peers,
disabled networking, a full backup budget, Allowed-Fast and writer backpressure.
The prior seek, late-copy, early-backup and choke regressions run with them.

```sh
python3 scripts/prepare_torrserver.py
cd torrent/client-patched
GOTOOLCHAIN=go1.25.7 go test -race -run 'TestFlickSeekQueue|TestFlickUrgentRace|TestFlickUrgentQueue|TestChokeGuard' -count=3 .
cd ../engine
GOTOOLCHAIN=go1.25.7 go test -race -tags=nosqlite ./...
GOTOOLCHAIN=go1.25.7 go test -race -tags=nosqlite server/torr/storage/torrstor server/torr/utils
```

Patch: `torrent/client-patches/0003-reserve-urgent-peer-capacity.patch`.
Removing only that patch and preparing again restores phase-two scheduling.
The global Go module cache and pristine TorrServer sources are unchanged.

The separate question of waiting for the tail prebuffer is still open. Its
bytes are included in the existing prebuffer budget, not added on top; this
patch neither removes tail reads nor changes index handling. No APK build,
installation or formal release is included in this change.
