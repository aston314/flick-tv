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

GitHub build and 117 validation pending. Preview.25's transparent launcher
icon fix and larger TV banner carry forward unchanged.

The shared TMDB poster card renderer also removes the redundant movie/series
suffix after the year. Title, year (or the existing unknown-date placeholder),
rating, actor role and special release notes remain in their existing fields.
This applies consistently to catalog grids, person works, collections and
recommendations without changing focus IDs or layouts.
