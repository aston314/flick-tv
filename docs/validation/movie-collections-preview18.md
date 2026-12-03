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
- 960×540 mobile/touch and 1920×1080: no page-level horizontal overflow;
  actor → collection → recommendation and reverse arrows worked. The measured
  gap from the lowest actor text to the collection heading was 28 logical px.
- 163 frontend tests, Go/Python/format checks, Go race/vet and the TV project
  contract passed. Regression coverage includes identity/locale/cache,
  chronological order, invalid/adult/duplicate parts, current-film exclusion,
  stale replies, retry, incomplete replies and row focus boundaries.

GitHub build and final 117 acceptance pending. Movie metadata and upcoming
labels do not claim that a playback resource is available.
