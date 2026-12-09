# SubtitleDB IMDb supplement — 2026-12-09

Scope: preserve the legacy subtitle source and add SubtitleDB for identified
movies and series. No Xunlei, Shooter, OpenSubtitles.com v1, API-key setting or
title-only fallback was added. Gestdown documents a TheTVDB lookup rather than
IMDb; Subtis IMDb support was not confirmed.

The menu sends separate requests so either provider can display results first.
New rows append without replacing previous result buttons. Source identity is
carried through download, cache/lock keys and remembered choices; equal numeric
IDs from different sources cannot load each other's subtitle files.

The displayed list always puts OpenSubtitles before SubtitleDB and preserves
each provider's existing result order. Both searches remain independent. If
OpenSubtitles arrives after a user has focused a SubtitleDB result, its rows are
inserted before the supplementary results without replacing the focused node,
changing its download identity or moving it on screen.

Checks passed:

- `go test -race ./...`.
- All `ui/*.js` syntax checks and 343 JavaScript behavior tests.
- Four Python release/source checks.
- Go formatting and `git diff --check`.
- HTTP fixtures cover IMDb/season/episode routes, season-zero specials, distinct
  simplified/traditional languages, conflicting identities, invalid data,
  partial language failure, 404 empty results, provider isolation and URL
  injection rejection.
- Browser DOM check with simulated source responses: 24 existing rows plus
  20 appended rows retained the same focused `subtitle-choice-18` node and
  scroll position (1266 px before and after). Rows remained equal-width in a
  column with the existing 8 px spacing. A separate reverse-order arrival
  check retained the first SubtitleDB row when the legacy results arrived.

The opt-in live test uses the actual Go search and download handlers without
keys. It succeeded for these samples:

| IMDb | Scope | Language | Supported rows returned | First download |
| --- | --- | --- | ---: | --- |
| tt0816692 | Interstellar | Simplified Chinese | 20 | 9095331, ASS |
| tt0816692 | Interstellar | Traditional Chinese | 8 | 9925625, SRT |
| tt0944947 | Game of Thrones S01E01 | English | 30 | 7162825, SRT |
| tt0944947 | Game of Thrones S01E01 | Simplified Chinese | 20 | 5557939, SRT |

The English lookup was capped at the first 30 entries. Counts are observations
from these requests, not catalog-wide availability claims. These were
computer-side checks; no APK was built locally, no installation was performed
on 117, and subtitle timing against actual playback was not assessed.

Run the network check explicitly:

```sh
FLICK_TEST_SUBTITLEDB=1 go test ./core/internal/server -run TestSubtitleDBLiveLookupAndDownload -count=1 -v
```
