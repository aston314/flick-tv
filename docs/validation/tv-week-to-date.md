# TV week-to-date shelves — 2026-12-10

Every existing Today shelf now has a Week shelf immediately after it: seven
language/animation groups and thirteen networks/platforms. The five Chinese
platform filter menus also offer Week immediately after Today, keeping their
other categories intact.

Week means Monday through the device's current local date, inclusive. On
2026-12-10 the range is 2026-12-07 through 2026-12-10. This is an episode-airing
date range, not a series-premiere range: older shows that update this week
remain eligible. An upper bound on the series' first air date excludes future
premieres. These dates describe TMDB's schedule, not playback-source availability
or the exact time of an episode's release during today.

The UI sends its local calendar date and, when supported by Intl, its IANA
timezone. Go forwards the timezone to TMDB and computes Monday with calendar
arithmetic. Without Intl the local date still travels explicitly, while TMDB's
default timezone behavior applies. Existing API callers without these fields
remain supported.

Home shelves and their More pages share one calendar snapshot, so crossing a
day/week boundary does not mix date ranges between pages. Re-entering Home on
a new date or timezone clears the old shelves and focus restoration, cancels
their requests, and rejects late callbacks. It does not refresh or move focus
on a timer while the user is browsing.

Existing behavior remains: six shelves per lazy batch, at most twenty posters
before More, More only above six results, empty shelves hidden independently,
and Back restores the originating More card and scroll position. Opening a
detail page does not dispatch more home batches in the background.

Validation:

- `go test -race ./...`, `go vet ./...` and `scripts/validate.sh` passed.
  The full UI suite passed 384 tests; four Python source/release checks passed.
- Calendar tests cover Monday, Sunday, month/year boundaries, leap years and a
  UTC+8 Monday that is still Sunday in UTC.
- Mock-upstream HTTP tests verify date, timezone, network, language and genre
  parameters, page 2, and retention of older series. Invalid calendar inputs
  fail before an upstream request.
- UI tests verify all twenty adjacent Today/Week pairs, six-row batches,
  pagination snapshots, an Intl-free fallback, new-day invalidation including
  synchronous abort callbacks, and detail-page scheduling suppression.
- Chrome fixture preview was inspected at 960×540 with mobile/touch emulation,
  1280×720, 1920×1080, 1024×768 and 1280×800. No horizontal document overflow
  was found; focus and card presentation retained the existing styles.
- Shared D-pad navigation moved Today → Week → general shelf → Week, skipping
  an empty Today shelf. Weekly fixtures showed twenty cards plus More; the
  section loaded its twenty-first card from page 2 with the same calendar and
  Back restored the originating More card. Tencent's Week filter preserved the
  original platform categories and sent the same calendar on pages 1 and 2.

Fixtures are synthetic UI evidence; mock requests verify query construction,
not TMDB schedule accuracy. No APK was built locally or installed on 117 for
this change.
