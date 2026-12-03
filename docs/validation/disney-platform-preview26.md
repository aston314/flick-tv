# Disney+ TV catalog · preview.26

Date: 2026-12-03. Disney+ is added immediately after Paramount+ in the existing
TV platform row, with popular series and new series categories. Movie catalog
filters are unchanged. Requests reuse the shared category/focus/pagination
paths and Go TMDB credential handling; no credential is added to the WebView.

Live official TMDB verification returned network 2739 with name `Disney+`.
`/discover/tv?with_networks=2739&sort_by=popularity.desc&language=zh&page=1`
returned 525 results at validation time. Popular queries use popularity.desc;
new series use first_air_date.desc, first_air_date.lte=today and vote_count.gte=5,
consistent with the existing platform categories. This is the TMDB Disney+
network catalog; it does not represent regional subscription availability.

Existing Go query contract tests cover both Disney categories, real page
numbers and language/credential preservation. Frontend contracts cover the
Disney paged request, placement after Paramount+ and category labels.

Browser real-data validation at 1920×1080 confirms Disney+ follows Paramount+,
popular page 1 has 20 items and page 2 appends to 40 without duplicates; new
series return descending dates. Left/Right connects Paramount+ ↔ Disney+;
Down/Up connects Disney+ ↔ selected category. 960×540 mobile/touch confirms
the last provider is visible without horizontal overflow and Down enters the
category row. Source validation passes with 164 frontend tests, Go and Python
checks plus the TV project contract.

Preview.25's transparent launcher icon fix and larger TV banner carry forward
unchanged.

The shared TMDB poster card renderer also removes the redundant movie/series
suffix after the year. Title, year (or the existing unknown-date placeholder),
rating, actor role and special release notes remain in their existing fields.
This applies consistently to catalog grids, person works, collections and
recommendations without changing focus IDs or layouts.

## GitHub package and 117

- Tag `v0.1.3-preview.26`, main commit
  `c7af9e8ab991955a0e04af2140466761a432a8e4`, versionCode 28.
- [GitHub Actions 47103668031](https://github.com/aston314/flick-tv/actions/runs/47103668031)
  passed all three jobs. The released 48,374,318-byte APK SHA256 is
  `9d72c9dbd4ce04e662fd3fd849df5f5c9fe582195559f46facb9a4c344825f2d`.
- An initial install attempt while the asset was still downloading was
  rejected as an incomplete APK, leaving versionCode 27 installed. After the
  download finished, APK and manifest checksums both passed; retrying
  `adb install -r` succeeded. Package inspection confirms versionCode 28.
- SHIELD Android TV / Android 11 startup succeeds. Device catalog has Disney+
  after Paramount+, popular page 1 contains 20 items and next page appends to
  40 without duplicates. Both categories load real data. Left/Right returns
  Paramount+ ↔ Disney+; Down/Up returns the selected category ↔ Disney+.
- Device movie and TV card metadata now contains only the year. The TV page
  was left on Disney+ new series after checking both movie and TV cards.
- Evidence lives under sibling `flick-tv-validation/20261203-preview26/`:
  `install.log`, `device-disney.json`, `device-movie-meta.json`, `disney-new.png`.
  No APK was compiled locally.
