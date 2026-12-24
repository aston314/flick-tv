# Seek request queue cancellation

Scope: the existing TorrServer `tsynik/torrent v1.2.34` dependency. No switch to
btorrent, player/UI changes, buffer reductions or new retry strategy.

## Reproduction and change

The peer writer used to refill only after outstanding requests fell below its
low-water mark. Removing an old piece from its request order woke the writer,
but did not remove the already-issued requests. A peer that stopped answering
those requests could therefore keep the new playback position waiting even
though it could serve that new position immediately.

Priority removals now mark the queue for a bounded check. Before refill, the
writer cancels requests whose final effective priority is None. It uses the
existing request deletion path to release slots and duplicate-request timers,
and sends ordinary Cancel messages through the bounded message writer. A
piece needed again before this check, including another reader's range, is
kept. `validReceiveChunks` counts each issued copy: a cancelled request can
still return after the same block is requested again on that connection.
Both legitimate replies are accepted, rather than the second disconnecting
the peer. A received block or Reject consumes one allowance; extra unsolicited
copies are still rejected. The existing duplicate-data and piece-verification
paths remain in force. Connections and downloaded cache data are retained.

The check is triggered by priority changes, rather than scanning the full
torrent or all peers on every received block. Backpressure leaves remaining
cancellations pending for the next writable opportunity.

## Host evidence

The same regression tests were run against pristine v1.2.34 and the patch:

- A full two-request queue changes from one piece to another. Baseline sends
  **zero Cancels and zero new requests**. The patch cancels the two obsolete
  requests and immediately issues the two new ones.
- A real loopback TCP BitTorrent peer accepts the opening requests but never
  returns those bytes. It can serve a later range over the same connection.
  Baseline returns no data before the test's **2-second deadline**. With the
  patch, a read at the new position returns 16 KiB of verified fixture bytes;
  the peer never serves the old data. Three race-enabled runs completed the
  new read in approximately **0.6–0.8 ms** on the development host.
- Still-wanted/reactivated pieces are preserved. Cancellation releases global
  request bookkeeping and timers, retains late-response acceptance, and stops
  correctly when the outgoing message buffer fills.
- Existing choke/Allowed-Fast guards are exercised alongside the new cases.
- Cancellation followed by a re-request accepts exactly two issued copies,
  rejects a third, and retains the other allowance when one copy is rejected.
- Full engine race tests pass, including seeded sequential playback, 64 MiB
  cache eviction/refetch, preload cancellation/restart and saved-position
  preparation. Cache/reader utility race tests and engine `go vet` also pass.

The timing fixture models a deliberately stuck old queue on a local machine.
It demonstrates removal of that dependency, **not** a real-world speedup ratio
or a prediction for TV first-frame time. The current 64 MiB cache, 50% preload,
verified player reads and one-second duplicate-request timeout are unchanged.

## Reproducibility

`scripts/prepare_torrent_client.py` verifies the pinned module archive with the
Go h1 content-hash convention, including its agreement with engine go.sum,
then applies the isolated patch under `torrent/client-patches/`.
The original TorrServer source manifest is unchanged. CI prepares and tests
this exact client before running the engine's seeded Range/eviction, resume
and cancellation checks. Source-checksum and archive-path rejection also have
Python tests.

APK packaging and physical 117 playback have not been performed for this
change. Device acceptance must compare seek recovery and sustained buffering
with the same source/cache/network conditions; no TV performance claim is
made from these loopback results.
