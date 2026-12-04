# Independent movie torrent providers and smaller search controls

Date: 2026-12-04. Code after preview.35; no updated APK installed during these
checks, and no user playback command issued on 117.

## Investigation

The second movie index is Torrentio. The old Go path fetched YTS/Torrentio
concurrently but waited for both before delivering one JSON response. It also
reported all transport errors as "连接失败或超时".

Host Torrentio requests failed in HTTPS setup (about 1.3 seconds), while YTS
returned HTTP 200 in 1.58 seconds. Device behavior differed: 117's installed
Go route returned both sources for Interstellar in 4.835 seconds (YTS 3,
Torrentio 197, 187 merged), and the currently displayed movie in 1.049 seconds
(YTS 3, Torrentio 13, 16 merged). An isolated WebView request to Torrentio's
manifest succeeded in 2.486 seconds. No particular historic device timeout
was captured; host TLS failure is not evidence that the device always fails.

## Changes and verification

- Provider discovery plus two independently cancellable movie requests. YTS or
  Torrentio can be used as soon as it responds. A failed provider retries alone,
  while successful cached results and open filters remain available. Configured
  custom providers make exactly one search; EZTV and legacy JSON are preserved.
- Backend tests hold Torrentio open while YTS's HTTP route completes, then fail
  Torrentio once and retry it successfully without increasing the YTS request
  count. Error codes distinguish timeout, cancellation, connection and HTTP
  failures; unsuccessful replies are not cached. Go race/vet pass.
- Frontend tests cover independent completion/retry, in-flight retry exclusion,
  hash merging without mutation, both-provider cancellation, stale callbacks and
  single custom-provider lookup. All 248 frontend tests and Python checks pass.
- Browser DOM/controller checks pass 11 assertions at desktop and 960×540 mobile
  contexts: first provider remains playable while the second loads/fails;
  open filters keep focus; retry dispatches only the failed provider; inserted
  higher-quality groups retain selected hash and the same vertical position
  (measured delta 0); duplicate hash badges/seeds merge; old callbacks cannot
  reopen the popup. These use controlled upstream replies, not live media.
- Existing entries preserve their within-group order when a later provider
  reports a different seed count. Resource focus IDs use canonical hashes.
  Filter buttons and option-panel DOM are not replaced on late provider results.
- Search toggle shrinks from 52×52 to 44×44 logical pixels; SVG is 24×24 and
  centred. Header has 8px permanent bottom padding, so the scroller stays clear
  after its own top padding has scrolled away. At 960×540, measured icon-centre
  offset is (0,0), fixed gap is 6 CSS pixels and the stage is 960px wide.

Local evidence is in sibling
`flick-tv-validation/20261204-independent-movie-sources/` and
`flick-tv-validation/20261204-torrentio-timeout/`. Installed-device acceptance of
the new picker remains separate from browser/controller and build checks.

CI run 47332804236 passed Go/WebView and pinned TorrServer jobs. Android Java
setup failed while downloading Maven dependencies with HTTP 429 from Maven
Central; this run did not produce an APK. It was not a Java compiler failure.
