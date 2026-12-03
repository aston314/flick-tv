# TMDB movie collections · preview.18

Date: 2026-12-03. Android compilation runs only in GitHub Actions.

## Data and presentation

Movie details preserve TMDB's `belongs_to_collection` ID/name. The Go endpoint
`GET /api/catalog/collection/{id}` requests TMDB `/collection/{id}` using the
existing credential, `language=zh`, network limits and metadata cache. It
rejects mismatched IDs, filters invalid/adult/duplicate parts, normalizes
poster URLs and orders dated films chronologically; missing dates sort last.

The movie detail displays the collection name and other films below cast,
before recommendations. Current film is excluded; no collection or no other
parts hides the entire section. Future release dates have a “尚未上映” note
while still allowing metadata browsing. Titles/posters use the existing
cards, cyan 5px poster focus and original palette. Cast-to-collection spacing
is 28 logical pixels. This is the movie's own collection, not an invented
shared universe or a TV franchise grouping.

Collection requests do not block detail/actor/recommendation rendering. They
have loading, failure/retry and stale-response protection. Empty/malformed
replies cannot leave an unusable focus target. Nested frames retain the exact
row DOM, selected card, horizontal scroll and page scroll. Returning from
actors or related-film details resumes an interrupted request if necessary.
Arrows connect actions → cast → collection → recommendations, skip missing
sections and stay bounded at horizontal row edges.

## Browser / automated evidence

- Real TMDB Matrix (603) reports collection 2344 and displays three other films
  in 2003/2003/2021 order. Right selected Matrix Revolutions; Enter opened it;
  Back restored Matrix and the exact original collection focus.
- Avengers (24428), collection 86311, displayed five other films. Doomsday and
  Secret Wars carried future-release notes in this response. Opening the last
  film and Back restored both focus and the horizontal scroll offset.
- Interstellar had no collection section. A simulated collection failure
  exposed a reachable Retry; retry recovered to the first collection poster.
- 960×540 mobile/touch, 1280×720 and 1920×1080: no page-level horizontal overflow;
  actor → collection → recommendation and reverse arrows worked. The measured
  gap from the lowest actor text to the collection heading was 28 logical px.
- 163 frontend tests, Go/Python/format checks, Go race/vet and the TV project
  contract passed. Regression coverage includes identity/locale/cache,
  chronological order, invalid/adult/duplicate parts, current-film exclusion,
  stale replies, retry, incomplete replies and row focus boundaries.

## Initial physical acceptance · preview.18

GitHub run `47066935031` passed all three jobs. The exact release APK from
commit `cd8df267c9cab4c584688f89da98f5edf107fed2` passed checksum validation:
`f983839c0c4fe72689c9c879146a4aa5c3b7ab0e4537592cfbc9c9392687ea13`.
Installed with `adb install -r` on SHIELD Android TV / Android 11 / WebView 120,
package `tv.flick.local.debug.preview117`, versionCode 20.

- Matrix showed the three expected other films. Physical Down from cast and
  Right selected Matrix Revolutions; its focus was visible and poster border
  computed 5px. Enter opened that film; Back restored the original collection
  card and scrollTop 319. Up/Down connected the recommendation row correctly.
- Avengers showed five other films, two with upcoming notes. Physical Right
  reached the final film; Enter/Back restored its focus and page position.
  Cast-to-collection gap was 28 logical pixels for both movie pages.
- Interstellar contained only cast and recommendation sections, without a
  collection placeholder.
- The device exposed native button vertical centering when upcoming-note
  cards made a flex row taller: some poster tops were 8.4375 physical pixels
  lower. The follow-up sets only the collection row to `align-items:flex-start`.
  Browser control showed all five poster tops at the same coordinate afterward.
  Final delivery is preview.20 to include this correction and the CI-detected
  cache-pointer synchronization fix.

Screenshots, focus/geometry JSON, checksums and install log are in sibling
`flick-tv-validation/20261203-preview18/`. Movie metadata and upcoming labels
do not claim that a playback resource is available.

## CI follow-up

The first preview.19 run `47069008365` failed its existing seeded torrent race
test: `Torrent.WaitInfo` wrote `cache` while the periodic expiration watcher
read it. No APK was published from that failed run. Patch 0004 publishes that
pointer atomically after `cache.SetTorrent`, uses atomic reads and skips
readahead before publication. The upstream cache object, sizes, Readers and
scheduling are retained. This is isolated from the metadata/collection code.

Repeated local verification runs use separate processes: upstream settings DB
singletons cannot be reinitialized with `go test -count=3` in one process after
`CloseDB`. This test-harness limitation does not establish another app failure.

## Final acceptance · preview.20

GitHub run `47071301785` passed all three jobs from main commit
`df80cb7ad567fdb0514985edcb9d26e186329b89`. The race fix also passed three
independent local `go test -race -tags=nosqlite -count=1 ./...` processes plus
the upstream storage/utils tests. No APK was compiled locally.

Downloaded release checksums passed. Exact APK digest:
`b36e67e3991a687a972258fde543012049749645382d8c1c930684376108c8eb`.
Covered the same preview package with `adb install -r`, versionCode 22;
library/history/settings remain intact.

- Matrix and Avengers collections both loaded on the final APK. Avengers'
  five poster tops measured exactly 262.3359375 device CSS pixels, including
  the two cards with upcoming notes. Row alignment computed `flex-start`.
- Physical Enter/Back on the last Avengers collection card restored that
  card, visible focus, scrollTop 364.5, 5px poster border and 28px actor gap.
- Harry Potter's seven other films exercised horizontal scrolling. Physical
  Right reached the last card, revealing it with rowScroll 182. Enter/Back
  restored `collection-movie-12445`, rowScroll 182 and page scrollTop 342.
- Automation stopped on that Harry Potter collection row. Evidence is in
  sibling `flick-tv-validation/20261203-preview20/` (APK/checksums, install log,
  screenshots and focused-state/alignment JSON). This is UI plus engine
  regression evidence; no new native playback performance claim is made.
