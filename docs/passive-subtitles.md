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
`state`, `documentId`, `revision`, `unchanged`, `tracks` and `cues`. Track zero
requests metadata without sending the full cue store. Supplying the previous
`documentId` and `revision` omits unchanged cues. Changing tracks must reset the
revision. `DELETE` with the matching `documentId` releases the parser state;
late releases cannot clear a newer session.

The shared service is polled by the playback UI once per second. It owns one
active parser and scans no more often than every 750 ms. Requests have a
three-second context bound. There is no background torrent reader or media file.
Closing the player aborts polling and releases subtitle state.

Info, Tracks and optional SeekHead references are parsed structurally. A fixed
"first 4 MiB header" is not assumed. Essential track metadata is retained in
memory, while copied media bytes are discarded after each scan. If the header
has never appeared in verified cache, the state remains `waiting-header`.

Range subtraction discovers new Cluster candidates. Fifteen overlapping bytes
around chunk/poll boundaries preserve split IDs and sizes. Candidate children,
timestamp and track numbers are checked; magic bytes alone are insufficient.
Known Cluster ends also provide structural anchors for the next Cluster.
Incomplete blocks retain their cursor and are retried; they are not marked as
successfully extracted. New seek ranges take priority over old scan backlog.

Each scan has a 4 MiB copy budget, including at most 1 MiB for discovery. The
reader retains only one temporary window. Metadata elements are capped at 1 MiB,
track private data at 256 KiB, and pending Cluster states at 128. The retained
cue store is capped at 3,000 cues / 4 MiB of text, favoring the playback position.
Trimming cues resets discovery coverage so a later backward seek can recover
them from available cache. Cue identity includes track and file block offset,
so simultaneous and overlapping subtitles remain distinct.

## Supported scope

- Matroska `S_TEXT/UTF8`, `S_TEXT/ASS` and `S_TEXT/SSA` text tracks.
- BlockGroup/BlockDuration, SimpleBlock with DefaultDuration, signed relative
  timestamps, TimestampScale, TrackTimestampScale, TrackOffset and CodecDelay.
- Known-size and unknown-size Clusters; timestamp must precede subtitle blocks.
- ASS/SSA codec private styles and packet text are returned to WebView/libass;
  translation uses plain text and exact floating-point cue times. ASS event
  reconstruction has the format's centisecond display precision.
- Compressed/encrypted or laced text subtitles, missing subtitle duration and
  other containers/codecs are not silently guessed. The UI offers online
  subtitles for unsupported formats. Embedded font attachments are not fetched.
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

## Validation

See [passive subtitle validation](validation/passive-subtitles.md). The local
checks and browser evidence do not constitute Android/117 acceptance.
