# Measure whether head preload waits for the tail

Scope: observation and controlled verification only. The upstream head/tail
layout, total preload target, reader priorities, responsive reads, error
handling and requirement to wait for both readers are unchanged.

## Measurement

`torrent/patches/0007-preload-timing.patch` adds an optional joined observer.
The existing `PreloadContext` entry point remains compatible. The engine's
start preloads and indexed-resume fallback use the observer and emit one small
`playback prebuffer timing` JSON record when a started pair of reads finishes
or is cancelled. Indexed resume's separate `preloadFrom` path is unchanged.

The record includes:

- The planned and actually read head/tail byte counts.
- `headMs` and `tailMs`: completion or termination time since entering the
  preload function, with independent completion flags.
- `tailOnlyWaitMs`: time from successful head completion until the tail joins,
  only when the tail terminates later. It is zero when the tail finishes first
  or no separate tail exists. Cancellation is explicitly labelled.
- `totalMs` and `result` (`ready`, `cancelled` or `failed`).

These are reader timings. Responsive preload can consume chunks before a
whole piece has verified. They do not measure a player's first frame or prove
that a file can start without its tail index. The record contains no filename,
magnet, infohash, media URL or subtitle text. There is no new polling, timer,
reader, network request or media buffer. The observer reads tail fields only
after the existing `WaitGroup` join. Preflight errors before readers start
retain existing error reporting and do not produce a reader timing record.

## Controlled evidence

The test uses the actual pinned torrent client, TorrServer RAM cache and
`PreloadContextWithTiming` over two local BitTorrent peer connections. Both
peers serve generated random fixture bytes; no third-party media is used.
One peer holds the head/interior pieces, the other the final 8 MiB. Each run
uses a cold receiver cache. Total preload is the usual 32 MiB: 24 MiB head
and 8 MiB tail, for a 64 MiB file with 1 MiB pieces.

Three race-enabled runs on macOS arm64 / Go 1.25.7 produced:

| Scenario | Head finished | Tail finished | Waiting only for tail |
| --- | --- | --- | --- |
| Both local peers respond normally | 174–187 ms | 106–112 ms | 0 ms |
| Tail peer's first read delayed by 2 seconds | 134–151 ms | 2088–2089 ms | 1937–1953 ms |
| Head peer's first read delayed by 2 seconds | 2159–2181 ms | 66–68 ms | 0 ms |

This reproduces a completed head waiting for tail data and distinguishes it
from head-bound delay. It does **not** establish how often that condition
occurs on public swarms or on 117's usual sources. The delay is deliberately
injected; the approximately 1.94-second wait is not a claimed optimization
gain. Removing the tail is not validated by these data.

The cancellation case stops after the head's 24 MiB while the tail is still
pending. It records `cancelled`, `headComplete=true`, `tailComplete=false`
and does not report a successful preload. A 12 MiB short-file case verifies
that overlapping head/tail ranges are read once and do not manufacture tail
waiting. All cases assert the original byte budget and one joined record.

The fixture connects its first loopback seed before announcing the second:
the pinned client's BEP40 reserve priority can otherwise replace same-host
peers before any reader needs data. This is fixture setup, not a production
scheduling change. A child test process isolates TorrServer's singleton
settings DB so repeated runs and the other engine tests do not reopen a closed
global DB. Production DB lifecycle is unchanged.

## Device boundary and next measurement

An additional attempt used 117's already installed debug 213 engine with a
separate temporary state directory and generated LAN test seeds. ADB went
offline before a valid timing sample was collected. No device timing or
public-source frequency conclusion is available from that attempt. No APK was
built or installed for this verification. The diagnostic change described
above is not part of debug 213.

The next useful device check is several cold starts with the diagnostic
build: compare `tailOnlyWaitMs` against `totalMs`, separate normal starts from
resume fallback, exclude cancelled/failed samples, and record source/cache/
network conditions. Do not infer a universal optimization from the injected
delay fixture. File-format/index-aware changes require separate start, seek
and resume checks before altering the completion policy.

## Reproduce

```sh
python3 scripts/prepare_torrserver.py
cd torrent/engine
GOTOOLCHAIN=go1.25.7 go test -race -tags=nosqlite -run '^TestPreloadHeadTailTiming$' -count=3 -v .
GOTOOLCHAIN=go1.25.7 go test -race -tags=nosqlite ./...
```

The existing engine seeded test also exercises prepare completion, play-now,
cancellation, cache eviction/refetch, stale requests and indexed resume with
the diagnostic wrapper in place.
