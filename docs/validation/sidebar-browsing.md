# Fixed sidebar modes and title history · 2026-12-04

Settings adds Menu display with Icons and text / Icons only. The default is
expanded (224 logical pixels); icons-only is 104 with centered 36px navigation
glyphs and a 44px brand mark. Labels remain accessible. The layout is fixed
while moving focus, entering content or changing pages. Mode selection uses
the existing immediate-save controller and retains its setting-row focus.
On a failed save the previous confirmed layout is restored, while the pending
selection and explicit Retry remain visible. Retry reapplies the selection.

The setting is persisted in Go's app-state file, independent of WebView origin
or local port. Missing/invalid saved modes default to expanded. A legacy
settings PUT that lacks this field preserves the existing mode. Startup applies
it before showing the app; layout changes update the shared sidebar width and
native-player resize path. Fullscreen detail/player policy remains unchanged.

My Library adds Recently browsed. A successfully loaded TMDB detail records
kind, ID, localized title, poster, year and score, even without playback.
Movie and TV IDs are separate, revisits deduplicate and update recency, and the
newest 500 titles are retained. The card explicitly shows Year · Movie or
Year · Series. A serial browse controller orders writes, reads and deletions,
preserves usable records on failed reads and provides an accessible Retry.

Clicking a recent card opens the original title details; nested actor/related
detail navigation retains its own stack. Returning restores the library tab,
focused poster, visual order and scroll. Recency is still updated in storage;
the current return view preserves its previous order until switching tabs or
pages so the focused poster does not jump.

All Media groups known TMDB resources by kind/ID rather than torrent/file.
The title card shows its original poster/title and latest episode when known.
Unidentified videos retain their existing cards. Batch selection expands a
title to its underlying media IDs; only fully selected torrent tasks are
eligible for release. Continue Watching retains direct playback for existing
playable media. Online/history-only entries reopen details to resolve a fresh
source rather than replaying an expired stream URL.

TMDB associations persist separately from progress, so clearing Continue
Watching does not lose All Media's title identity. Saved online title records
remain discoverable without a live torrent. Removing a torrent cannot revive
its media from saved title metadata. Removing browsing records affects only
Recently browsed, preserving viewing progress, media and torrent tasks.

## Validation

- `scripts/validate.sh`: Go tests, JS syntax, 183 frontend tests, three Python
  checks and whitespace checks passed. `go test -race ./core/internal/server`,
  `go vet ./...` and the TV project contract passed.
- Go checks cover recency/deduplication, kind isolation, restart, the 500-entry
  limit, invalid inputs, failed writes/removals, deletion isolation with zero
  engine requests, old settings migration, legacy writes, online history and
  title metadata surviving cleared progress, and no removed-torrent revival.
- JS checks cover grouping/all member IDs, legacy online identity, stable
  return ordering, queued visit/read/delete ordering, failure retention/retry,
  external detail return and retained independent browse records.
- Shared Go fixture at localhost:64014: 31 flow checks passed at each of
  1280×720 desktop, 960×540 mobile/touch with an Android host stub, and
  1920×1080 desktop. Checks cover centered icons, accessible names, navigation
  wrap/boundaries, unchanged mode during navigation, classification, nested
  detail return, deduplication, batch confirmation/cancel/failure/success,
  preservation of playback records, grouped delete payloads, HTML fixture
  player entry, mode failure rollback/retry and layout overflow.
- The Go preview was stopped and restarted on another port (64015) with the
  same state directory. Icons-only mode and both movie/series browse cards
  restored. The preview was then returned to port 64014. A simulated failed
  first browse read exposed the retry action through the D-pad route, and
  Retry loaded both records without moving focus into a new card.
- Screenshots of settings in icon mode and Recently browsed were visually
  inspected. Evidence scripts/results are in sibling
  `flick-tv-validation/20261204-sidebar-browsing/`.

No APK was compiled locally or published, no tag was created, and 117 was not
operated or updated for this change. Device startup, native-video geometry
and physical remote acceptance still require the next GitHub APK.
