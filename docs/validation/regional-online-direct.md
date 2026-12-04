# Direct regional online sources

Date: 2026-12-04. Code after preview.35; no new APK installed or remote commands
sent to 117 during these changes. Android packaging runs in GitHub CI only.

This records the initial preview.36 five-site picker. Its parallel presentation
is superseded by [the single-source picker](regional-online-single-source.md);
the direct host source observations below remain historical evidence.

## Contract

- TMDB original language controls the movie and series detail entry policy.
  English keeps existing torrents and Vidrock/Hexa; non-English uses five
  regional online providers. No external proxy prefix/fallback is used.
- Metadata comes from fixed Go adapter endpoints. Frontend supplies TMDB
  identity and optional numeric `vodId`, not arbitrary search or media URLs.
  Backend fetches TMDB metadata and validates returned title/type/season/year.
- MacCMS multi-line playlists retain only the requested episode and direct
  HTTPS HLS/MP4 URLs. Search-result ambiguity produces selectable versions.
  Other seasons, the Squid Game reality-show spinoff and commentary are rejected.
- Sites resolve independently, with per-site retry, cancellation and stale
  response guards. Version selection moves focus to the stable primary button
  before removing the old choices. Successful detail results offer re-selection.

## Evidence

Direct host searches for 鱿鱼游戏 returned HTTP 200 from all five metadata
origins. Responses exposed an important mismatch risk: the first result can be
the reality-show spinoff. Matching therefore does not select the first result.
The 佚名 title includes both Chinese and Korean season markers; its real title
is included in the matching regression test.

A temporary Go probe used the real adapter, `Transport.Proxy=nil`, TMDB identity
S2E1 and known title/original-title metadata. It read selected HLS manifests,
never video segments. It was removed after recording the following result:

| Provider | Returned line | Direct media-manifest result |
| --- | --- | --- |
| 非凡 | ffm3u8 · 第01集 | HTTP 403 |
| 佚名 | mym3u8 · 第01集 | HTTP 200, valid HLS master, maximum advertised 720p |
| 优质 | 1080zyk · 第01集 | HTTP 403 |
| 量子 | lzm3u8 · 第01集 | HTTP 404 |
| 如意 | rym3u8 · 第01集 | HTTP 403 |

All returned language labels were 韩语. Non-200 results were not worked around
using external proxy links. Native first frame, seek, sustained speed and
subtitle behavior remain unverified for these providers. An API returning a
media URL or an unknown-quality line does not establish playback success.

Browser checks use the same Go detail/provider fixtures, with controlled
per-site replies so loading/failure/version selection are repeatable. Fifteen
assertions pass at 1280×720, 1920×1080, desktop 1920×817 and mobile-context
960×540:

- Japanese movie has only the online action and regional registry; English
  movie retains both actions and the existing Vidrock/Hexa registry.
- Site failure keeps another site's ready choices; selecting a version sends
  its ID without starting media. Re-selection uses retained choices.
- All five provider sections can be reached by the directional router; row
  boundaries are deterministic and a focused fifth provider scrolls into view.
- Closing cancels outstanding requests and restores the movie online action.
- Korean TV S2E3 dispatches that exact season/episode to each regional site,
  without requesting torrent sources or starting media during validation.

Go regression tests cover language/co-production policy, direct adapter routing,
spinoff/season/type rejection, numeric/string metadata, ambiguous version choices,
correct-episode-only manifest inspection, year mismatch and missing episodes.
All 251 frontend tests, Go race/vet and three Python checks pass for
implementation commit `7ef01af`.
[GitHub CI 47337418549](https://github.com/aston314/flick-tv/actions/runs/47337418549)
passed Go/WebView, pinned TorrServer tests and Android APK build/content/identity
checks. This was a branch build, without a release or installation to 117.
Local evidence is in the sibling directory
`flick-tv-validation/20261204-regional-online/`.
