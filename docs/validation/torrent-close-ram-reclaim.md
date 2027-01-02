# Retained RAM piece cleanup (2027-01-02)

## Baseline and scope

A reported historic 4K system stall could not be replayed from the current
history. Controlled Android TV tests used a generated silent 3840×2160 HEVC
30 fps 45 Mb/s, 32-second MP4, and a private LAN test torrent with 4 MiB pieces.
The installed 0.1.38 engine's sustained verified Range reads were 9.62 and
10.86 MiB/s, with immediate release acknowledgement but 90–144 MiB process
PSS after 12 seconds. Three consecutive reads/releases in one process left
cache bytes and readers at zero but retained about 105 MiB RSS after the third
release. System available memory stayed about 925 MiB. Independent MPV actual
hardware decoding (`OMX.Nvidia.h265.decode`) remained responsive; this was not
a combined Flick playback test. No freeze or runaway leak was reproduced.

Seedpipe uses a bounded 64 KiB slab pool, decommits free pages, and closes idle
peer resources. See its public implementation in
[pool.rs](https://github.com/lieranderl/seedpipe/blob/main/crates/store/src/pool.rs)
and [mem.rs](https://github.com/lieranderl/seedpipe/blob/main/crates/store/src/mem.rs).
We do not adopt this different storage or idle policy; the Go cache remains
unchanged while a playback session is active.

## Candidate

The pinned upstream close path removes the cache's map and calls GC before
all upstream references to `PieceImpl` are guaranteed to be gone. The eighth
patch explicitly clears RAM backing buffers under the existing piece lock
at close, and rejects stale writes after that closure. It does not call
priority/completion methods in the close routine (avoiding a client lock
cycle), alter the RAM target, prebuffer target, pause, seeking, normal
playback, source selection, or the native player.

A deterministic regression retaining a 4 MiB piece reference and another
racing close with writes **failed on the previous code** (4,194,304 bytes
remained), then passed five repeated race-enabled runs with the patch.
Device release comparison is required before publishing this candidate.
