# Persistent torrent subtitle cues and playback cleanup

The Go core owns a bounded successful-cue journal. It is separate from
TorrServer's transient RAM pieces and independent of any player. Reopening the
same torrent file/track under a new session, or changing the translation batch
grouping, reuses individual successful records. A cache miss translates only the
missing cues and merges the successes into the same document.

## Identity and format

File path: `subtitles/cue-cache/<hash>_<fileId>_<trackId>_<target>.json`.
`fileId` is the original zero-based metainfo file index and `trackId` is the
Matroska track number supplied by the independent parser. Player-native track
IDs, random cache sessions and display language are not persistent keys.

Each document contains `policy`, `source`, `target`, and `entries`. The source
retains normalized track language, original codec, title/flags and CodecPrivate
for ASS/SSA rendering. Loading checks identity, source language/codec and the
`hy-daily-spoken-cues-v2` policy; schema/prompt/provider-policy changes can bump
that version without reusing incompatible output.

Entries use SHA256 of original start/end times, trimmed original text and raw
ASS packet. Times retain their floating-point precision. Packet identity keeps
overlapping ASS events with different styles/read order distinct. A record has
`start`, `end`, `text`, optional `ass`, and `translated`. No queued, pending,
failed, empty, truncated-stream or filtered state is written as a success.

## Restore and translation

`POST /api/subtitles/translation-cache` takes:

```json
{
  "source": {
    "hash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "fileId": 2,
    "track": {"id": 3, "language": "en", "codec": "S_TEXT/UTF8"}
  },
  "targetLanguage": "zh",
  "position": 300,
  "locale": "zh-Hans"
}
```

For discovery, use `track: {"id": 0}`: the response lists up to 64 locally
available tracks and `lastTrackId` for that file/target, without loading every
document's entries. With a real track, return original/translated records from
30 seconds behind through 120 seconds ahead, at most 3,000 cues. Both operations
read only disk; they do not open media, consult TorrServer, activate a torrent,
authenticate or request translation.

Playback discovers saved tracks as soon as its UI is presented. It can restore
the recently used track before new torrent metadata arrives; an existing native
selection is matched by language and bitmap/manual-off choices are respected.
Explicit selection also works. The original text/time model and ASS styling are
restored alongside translations, so already saved passages do not wait for fresh
extraction. Fresh cues merge with restored originals rather than replacing them.

The translation controller restores before scheduling HY, and reloads the local
window after seek/target changes or when moving more than 60 seconds from the
last restore position. Generation guards reject responses from old tracks,
targets and playback sessions. Same-language filtering still applies to both
restored and newly extracted cues. In-memory cues/results remain bounded at
3,000, retaining entries near playback.

`POST /api/subtitles/translate` accepts optional `cache` (the source object),
`position`, and cue `start/end/ass`. The upstream HY request still contains only
marked plain text and languages. Original text/time/ASS metadata is local.
Returned cue IDs follow the caller, so regrouping/reordering and changed caller
IDs reuse the same disk entry. With no cache source the legacy contract remains.

Successful batches are committed before returning. If marker recovery splits a
batch and a later split fails/cancels, any fully validated successful prefix is
still committed. Cache lookup precedes provider cooldown/auth, so local hits can
display offline or while HY is rate limited. `cached` indicates all request cues
were found; `persistent` indicates usable persistent storage/save was available.
Disk write failure does not turn usable translation into a playback failure.

## Bounds and crash behavior

- 50 MiB and 1,024 JSON files across the cue journal and legacy translation cache.
  The legacy cache additionally keeps its existing 8 MiB / 256-file sublimit.
- 30-day inactivity expiry; hits refresh mtime at most once a minute. Eviction
  uses that last-used time. Cached targets and tracks have independent records.
- 2 MiB / 6,000 entries per document; overflow keeps successes nearest playback.
  Dropped entries are ordinary future misses, never permanent completion marks.
- Writes merge under a mutex, use a private unique `.tmp`, sync the file, then
  rename atomically. Old JSON survives an interrupted pre-rename write. Startup
  removes orphan temporary files before publishing core readiness.
- Maintenance runs at startup, after writes, and during reads no more than once
  a minute. It removes oversized/expired files and enforces aggregate bounds.
  The journal retains no per-document maps in service fields after an operation.

These budgets are text payload/file limits, not a process RSS guarantee. Go GC
and allocator reuse may keep RSS above the amount of live subtitle data.

## Stop, switch and device scope

Close aborts extraction, track-formatting, archive reads and translation requests,
clears the overlay/ASS worker and drops old cue, track, download, source and queue
references. The extractor remains one active parser with bounded fragments.
Each playback has an independent owner; late GET/DELETE from recently closed
owners cannot resume extraction or clear a new same-file playback. Retired-owner
history is bounded at 64 / five minutes. Cancelled queued requests are checked
before changing ownership. There is no permanent extraction worker.

TorrServer release behavior remains: exiting/different sources release playback,
and new preparation releases the old session even for a same-torrent next file.
No new torrent reader, media disk cache or background download is introduced.

Files are local to a device. The same schema/core works on Android/web/desktop;
automatic cross-device sync and an import/export UI are not implemented.

## Validation

Go race tests cover restart/new session/new IDs/reordered batches, partial viewing
and missing-only translation, target/track/raw-text isolation, prefix success
followed by failure, cancellation without success, atomic-write crash leftovers,
policy corruption, LRU/TTL/aggregate/per-document bounds and concurrent merges.

The frontend tests restore originals/translations before live extraction, keep
ASS overlaps, guard seek/target/close callbacks, bound result maps, preserve PGS
and manual-off selection, and clear references over 40 episode switches. Core
tests run 80 owners through the same hash/file/cache generation, proving old
cleanup/read rejection and parser release after each close.

A freshly started production core loaded two seeded persistent records from disk
with no transfer engine configured. The browser's real player/controller/overlay
listed `英语 [SRT]` and displayed the original with its Chinese translation at
301 seconds using only local archive requests. A translation request with a new
document/cue ID returned `cached: true, persistent: true`. After stopping and
restarting that core against the same directory, discovery automatically
selected track 3 and restored both cues with just two local archive requests.
The separate mock-HY
integration tests create records through successful production translation code.

Go race checks, the repository validation script and 91 Node tests passed.
The signed 0.1.2 preview was built in GitHub Actions and validated on device 117:
real BitTorrent MKV playback, SRT/ASS WebView display, genuine HY translation,
19-cue restoration after app/core restart without another translation request
for the saved passage, episode isolation and Back cleanup passed. See
[the device report](validation/release-0.1.2-117.md). The short device checks and
cleanup tests establish lifecycle behavior, not a process RSS hard limit or
multi-hour stability guarantee.
