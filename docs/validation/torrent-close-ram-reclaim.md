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
## Android device A/B (CI 53227061084, before enabling the launcher flag)

Same private synthetic file, same 4 MiB piece size and 12 MiB/s peer cap:

| Case | Active PSS | 1s after release | 12s after release | Sustained read |
|---|---:|---:|---:|---:|
| 0.1.38, one peer | 90.13 MiB | 90.22 MiB | 90.24 MiB | 10.86 MiB/s |
| Candidate, one peer, default Android Go behavior | 92.16 MiB | 92.22 MiB | 92.40 MiB | 10.93 MiB/s |
| Same candidate binary with `GODEBUG=madvdontneed=1` | 79.30 MiB | 23.93 MiB | 24.73 MiB | 10.95 MiB/s |

Logical cache and reader counts went to zero even in the default case. This
is not evidence of a continuously growing leak: Android Go can return free
pages lazily with MADV_FREE, while the memory remains resident in RSS/PSS.
The controlled environment-only change uses MADV_DONTNEED, promptly returns
those pages, and did not reduce measured sustained byte throughput. GC trace
showed live heap about 1 MiB after release and approximately 76 MiB scavenged.
The app sets only the Android **transfer sidecar** launch environment; the
Go core, native MPV, macOS/Windows, buffer sizing and playback policy are
unchanged. Existing other debug settings are preserved. The test uses
`gctrace`/`scavtrace` only in the standalone diagnostic process, not the app.

In three successive read/release cycles in one process with the same flag,
cache bytes and readers returned to zero each time. PSS was 84.45→21.29 and
82.09→22.60 MiB at the first two releases; PSS sampling was unavailable for
the third, but system available RAM rose from 977160 to 1039896 KiB, and was
1050596 KiB after another 15 seconds. No accumulating system memory pressure
was observed in this bounded test. The comparison does not establish the
cause of the historic system stall.
