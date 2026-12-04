# Passive embedded subtitles

Torrent subtitle acquisition belongs to the Go core and is independent of the
video player. The current path is:

```text
player media request -> TorrServer's existing Reader and RAM cache
                                      |
                         verified cache-only snapshots
                                      |
                          independent Go MKV parser
                                      |
                     WebView original cues + batch translation
```

## Upstream boundary

`torrent/patches/0003-passive-cache.patch` adds a new cache implementation file
and its tests to the pinned MatriX.152 build copy. Pristine `torrent/upstream`
is unchanged. It does not change download scheduling, media Readers, eviction,
preload or cache capacity. The HTTP routes live in our existing engine adapter,
not the full upstream Gin application.

- `GET /cache/ranges?hash=<infohash>&id=<index>` returns
  `{"session":"...","file_size":123,"ranges":[{"start":0,"end":123}]}`.
- `GET /cache/read?hash=...&id=...&session=...&offset=...&len=...` returns an
  exact binary copy or immediate 404. `len` must be 1 byte–4 MiB; ranges are
  file-relative and half-open. A stale/missing session token returns 409.
- `id` is the app's **zero-based original metainfo file index**, not the
  standalone TorrServer web API's sorted one-based ID.

Only existing active sessions and selected video files can be inspected.
Neither route calls activation, `GotInfo`, `Stream`, `NewReader`, normal piece
`ReadAt`, verification or priority setters. Completed pieces are locked in
ascending order during a copy, so concurrent verification/eviction cannot expose
unverified or cleared buffers. An error discards the whole HTTP response buffer;
there is no short successful 200. Passive access does not change `Accessed` or
start cleanup. RAM remains the deployed storage mode.

The range list is advisory. Eviction between requests is normal; callers retry
later instead of waiting or requesting a missing torrent piece. Session tokens
prevent mixing reopened sessions with the same hash/index.

## Core service and parsing

`core/internal/passivesubs` has no player, torrent, FFmpeg process, translation
provider or media-network dependency. It consumes a range snapshot and an exact
cache-copy function. `core/internal/server/subtitles_passive.go` supplies that
function using only the two cache endpoints, with redirects disabled.

`GET /api/subtitles/embedded?hash=...&id=...&track=...&position=...` returns
`state`, `documentId`, `revision`, `unchanged`, `tracks`, `cues` and `pending`.
Tracks include canonical language codes and locale-aware names/flags; see
[track metadata](subtitle-track-metadata.md). An optional `locale` selects their
display language without changing parser state or cue revision. Track zero
requests inventory and language samples without retaining every track's full
cue timeline. A nonzero track reserves the 3,000-cue / 4 MiB text budget for the
selected subtitle. Other unknown-language tracks continue bounded sampling;
known or confidently identified unselected text payloads are skipped. A track
switch re-extracts its timeline from verified cache, including the available
prefix of an unfinished Cluster, and bypasses the normal scan throttle once.
Supplying the previous
`documentId` and `revision` omits unchanged cues. Changing tracks must reset the
revision. The product adds a unique playback `owner` to every GET and DELETE.
`DELETE` with that owner releases the parser even if the first GET has not
completed. Recently closed owners are rejected, preventing late reads or cleanup
from touching a newer playback of the same hash/file/cache generation. Legacy
owner-less calls can use matching `documentId` only when no product owner exists.

The shared service is polled by the playback UI once per second. It owns one
active parser and normally scans no more often than every 750 ms. A native
subtitle gap can request `urgent=1`, bypassing that throttle at most once per
200 ms; frontend requests coalesce behind one active scan. `scan.sequence` and
`scan.performed` report what actually ran, without inferring missing bytes from
the playback timestamp. Requests have a
three-second context bound. There is no background torrent reader or media file.
Closing the player aborts polling and releases subtitle state.
Successfully translated cues can be restored from the independent
[local cue journal](subtitle-cue-persistence.md) before the header reappears.

Info, Tracks and optional SeekHead references are parsed structurally. A fixed
"first 4 MiB header" is not assumed. Essential track metadata is retained in
memory. Only explicitly requested unfinished headers, essential metadata and
text subtitle fragments survive between scans. If the header
has never appeared in verified cache, the state remains `waiting-header`.

Range subtraction discovers new Cluster candidates. Fifteen overlapping bytes
around chunk/poll boundaries preserve split IDs and sizes. Candidate children,
timestamp and track numbers are checked; magic bytes alone are insufficient.
Known Cluster ends also provide structural anchors for the next Cluster.
`discoveryCoverage` describes searched bytes, not completed extraction. Parser
cursors and pending byte ranges are separate. Incomplete text Blocks, split
EBML IDs/sizes, timestamps and BlockGroup durations can arrive in different
polls or out of order. Already copied pieces of those elements remain available
when the original cache bytes are evicted. Overlaps are clipped and adjacent
fragments merge. Successfully consumed bytes are released. New seek ranges take
priority over old scan backlog.

Each scan has a 4 MiB copy budget, including at most 1 MiB for discovery. The
reader retains only one temporary window. The persistent fragment store is
bounded at **2 MiB**, at most **128 KiB per allocation / 1,024 fragments**,
with a **60-second inactivity TTL** and oldest-progress eviction. Expired
fragments and cursors are cleaned at the next scan; closing playback releases
the parser immediately. Pending Cluster cursors and unfinished header candidates
are each bounded at 128. TTL/LRU
removal does not mark bytes extracted; available cache can be read again later.
Metadata elements are capped at 1 MiB and track private data at 256 KiB. The retained
cue store is capped at 3,000 cues / 4 MiB of text, favoring the playback position.
Trimming cues resets discovery coverage so a later backward seek can recover
them from available cache. Cue identity includes track and file block offset,
so simultaneous and overlapping subtitles remain distinct.

`pending` reports `bytes`, `peakBytes`, `fragments`, `evictedFragments`,
`expiredFragments`, `headerCandidates`, `limitBytes` and `ttlSeconds`. These count
retained fragment payload, **not process RSS or temporary allocation peaks**.
They reset with the file/cache generation and are available for real-device
diagnostics without adding implementation details to the playback UI.

## Supported scope

- Matroska `S_TEXT/UTF8`, `S_TEXT/ASS` and `S_TEXT/SSA` text tracks.
- BlockGroup/BlockDuration, SimpleBlock with DefaultDuration, signed relative
  timestamps, TimestampScale, TrackTimestampScale, TrackOffset and CodecDelay.
- Known-size and unknown-size Clusters; timestamp must precede subtitle blocks.
- ASS/SSA codec private styles and packet text are returned to WebView/libass;
  translation uses plain text and exact floating-point cue times. ASS event
  reconstruction has the format's centisecond display precision.
- Compressed/encrypted or laced text subtitles, missing subtitle duration and
  other containers/codecs are not silently guessed by this parser. Native text
  tracks remain selectable; the optional player adapter can fill same-track gaps
  from already decoded timed text. The UI also offers online subtitles.
  Embedded font attachments are not fetched.
- PGS remains selectable and visible through the native bitmap path and is
  excluded from translation. This does not tie text extraction to MPV.

This improves batching when several upcoming cues are already in verified
cache. It cannot obtain subtitles ahead of the swarm, read evicted bytes or
guarantee a fixed amount of lookahead. Waiting for piece verification can lag
responsive video reads. No extra torrent download is initiated to close that
gap. Local cache copying/EBML parsing does consume bounded CPU and RAM.

Matroska semantics follow the official [subtitle storage specification](https://www.matroska.org/technical/subtitles.html),
[timestamp and block notes](https://www.matroska.org/technical/notes.html) and
[element definitions](https://www.matroska.org/technical/elements.html).

## Deferred extensions

Add these only when a real source requires them; all reuse the cache-only
contract and must preserve its no-download behavior.

- **Matroska ContentEncoding:** detect scope/type/order and compression method
  before text decoding. `ContentCompAlgo=0` is zlib; `3` is Header Stripping,
  which prepends `ContentCompSettings` and is not zlib decompression. Decode
  multiple encodings in reverse encoding order. Bound decompressed output and
  keep encryption/unsupported methods explicit. Current tracks remain marked
  unsupported, rather than producing garbage or guessing from decode errors.
- **MP4 mov_text:** a future adapter can retain the `moov` sample tables,
  resolve text sample offsets and times (including edit lists), then read only
  cached subtitle samples through the same two interfaces. `moov` may be at the
  tail and unavailable; wait for it instead of creating a media Reader.
  Fragmented MP4 needs its own `moof` handling and is a separate capability.
- **Large/high-bitrate Clusters:** keep skipping video/audio by EBML length.
  Pending payload should depend on unfinished text/metadata, not Cluster size.
  Observe fragment bytes/peak/TTL/LRU statistics on devices before tuning the
  budget. The synthetic 16 MiB video-block test is not a 4K playback benchmark.

## Validation

See [passive subtitle validation](validation/passive-subtitles.md). The local
checks and browser evidence do not constitute Android/117 acceptance.
