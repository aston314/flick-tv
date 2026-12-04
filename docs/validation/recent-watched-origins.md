# Recently watched, library ratings and title origins

Date: 2026-12-04. This supersedes the detail-visit recording policy in
`sidebar-browsing.md`.

- My Library uses Recently watched. Opening a TMDB detail or a source dialog
  does not record a title. The player's existing first-frame and duration gate
  confirms playback before saving history with `started: true`; the Go history
  transaction then updates a distinct, bounded watched-title index.
- Existing state migrates once from non-hidden, actually watched resource
  history. Old browsing snapshots contribute metadata but never eligibility or
  recency. Separate kind/ID keys deduplicate episodes and resource versions.
  A migration marker prevents deleted entries returning at the next restart.
- Watched cards open TMDB details; Continue watching retains its existing
  resource resume behavior. Removing watched entries preserves progress,
  media associations and torrent tasks. Playing again restores the entry.
- Watched and All Media title cards use the existing poster rating badge.
  New playback contexts retain the score. Missing legacy metadata loads in the
  background with two requests at a time, initially for twenty entries and
  then as focus advances. It updates existing cards without changing recency,
  and cannot resurrect a removed watched title. Failed reads preserve cards.
- Detail responses include the original language code/name and deduplicated
  origin countries, falling back to production countries. The existing Chinese
  CLDR dictionaries supply display names; codes remain structured for future
  localization. The metadata line places country and original language after
  genres. They describe the title, not the selected source's audio tracks.

## Verification before APK

Go tests cover one-time migration, unplayed/hidden exclusion, kind isolation,
first-frame confirmation at position zero, deduplication, ordering, persistence,
bounded storage, independent deletion, replay, transactional failures and no
torrent-engine calls. Metadata tests cover Chinese language/country labels,
country deduplication/fallback and absent fields. Watched metadata refreshes
preserve recency and do not create entries.

JavaScript checks cover read/delete serialization, a history write racing an
older read, failed reads/removals, bounded metadata requests and deleted cards,
and the player's first-frame history gate. The shared Go/browser fixture was
exercised at 1280×720, Android-like mobile 960×540 and 1920×1080: browsing detail
alone left watched empty; real HTML fixture playback added one series with 8.9;
the badge appeared on watched and All Media cards; removing watched preserved
the resource history. The detail line displayed genres followed by 美国 · 英语.
No horizontal overflow was found.

Installed-device and exact APK evidence is recorded separately after CI.
