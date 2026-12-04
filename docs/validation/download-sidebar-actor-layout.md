# Subtitle downloads, compact-sidebar posters and actor placeholders

Date: 2026-12-04. Changes after preview.35; no replacement APK installed in this
validation session.

## Findings

The subtitle service previously applied a 15-second upstream timeout, returned
one generic connection message, made no automatic retry, and held a global
mutex through network download and decoding. A successful second click alone
does not establish which of timeout, transient transport or HTTP failure caused
the user's earlier incident. There was no retained failed-request evidence.

The icon-only sidebar narrowed from 224 to 104 logical pixels, but catalog CSS,
markup and navigation still used five columns. Poster catalog navigation and
pagination now use the same `data-focus-columns` as rendering: expanded = five,
icons = six. Movie/TV lists and TMDB portrait grids in the library share this
policy. Fullscreen actor works keep their existing six-column layout; landscape
local-video cards retain their original geometry. Changing sidebar mode updates
existing grids in place and reveals the same focused node.

The 117 screenshot showed missing actor portraits with the silhouette below
the circle centre. The SVG had a fixed 30px top margin in a 108px circle, plus
an off-centre visible path in its viewBox. Flex centring and a corrected viewBox
now align the visible silhouette bounding-box centre to the avatar centre.

## Checks

- Real subtitle endpoint on host → updated Go → Stremio: file 1962760170,
  first download HTTP 200 in 5.223 seconds, 58,504 text characters, one attempt;
  subsequent cache read HTTP 200 in 1.652 ms, zero network attempts. No historic
  failure was reproduced; this is host transport evidence, not installed-device
  retry evidence.
- Mocked upstream checks cover timeout/408/503 then success in one user request,
  permanent 403/404 and long 429 Retry-After without retry loops, invalid HTML,
  per-file deduplication, unrelated concurrent files, cancellable lock waits,
  and distinct 504 timeout errors. Go race/vet pass.
- Frontend checks cover repeated-click suppression, retained row focus,
  cancellation and late results, plus 5/6-column Up/Down, row boundaries and
  next-page targets. All 244 frontend tests and three Python checks pass.
- Browser at 960×540 mobile/WebView-like context: icon sidebar gives six actual
  CSS grid columns, 127.24 CSS-pixel cards and a 960px rendered stage. Down from
  card one reaches card seven; Up returns to one; Left from seven reaches the
  sidebar; Right from six stays at the row edge. At 1280×720 the setting switches
  actual five/six columns without changing global scale or font sizes.
- Actor placeholder in the real fixture detail DOM: visible SVG path centre
  offset is (0, 0) relative to the 108px avatar, including the no-image actor.
  Screenshot visually inspected. The installed 117 screen was inspected only;
  no remote keys, track changes or playback interruption were issued.
- A fixture playback-history record verifies both all-media TMDB portrait groups
  and recently-watched portraits use six columns in icon mode; local landscape
  items keep four. Movie/TV lists also render six columns.
- The top-right movie/TV search toggle now has a circular border (52×52 logical
  pixels, radius 50%). Opening it still focuses `catalog-query`; the expanded
  input keeps its existing geometry.

Screenshots and local evidence: sibling
`flick-tv-validation/20261204-download-sidebar/`.

[GitHub Actions 47327795914](https://github.com/aston314/flick-tv/actions/runs/47327795914)
passed all three jobs for `ef26a16`: Go/WebView checks, pinned TorrServer
contracts and Android compilation/package inspection. The following search
circle-only CSS change was checked in the browser (52×52, 50% radius, input
focus preserved). No APK from this run was installed or published as an update.
