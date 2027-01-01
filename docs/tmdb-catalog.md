# TMDB catalog and source identity

The catalog uses TMDB v3. The Settings → TMDB Connection setting offers 自动 (official first, fallback on connection failure), 官方直连 (official only), and 代理优先 (CUB first, Skaz second, official fallback). API and artwork have independent route status and a short five-minute successful-fallback hold. No retry for an authoritative 401 on official TMDB, 404, or 429. A connection test uses configuration metadata and one small public artwork without playback or account data.

The primary third-party endpoints are `https://apitmdb.cub.red/3` and `https://imagetmdb.cub.red/t/p/`. The backup pair is `https://apitmdb.cubnotrip.top/3` and `https://imagetmdb.cubnotrip.top/t/p/`. Proxy-enabled API requests may forward the app TMDB credential; this is disclosed in Settings, and the official-only mode never sends it to either proxy. No remote script, identity parameter, HTTP downgrade, arbitrary host or redirect is used.
Every metadata request explicitly sends `language=zh`. Movie and TV catalogs
are separate from the existing selected Torrent library and playback history.
Browsing metadata never creates a Torrent task or downloads video pieces.
The existing blue/violet product palette is retained.

## HTTP contracts

| Application endpoint | TMDB endpoint | Parameters |
| --- | --- | --- |
| `GET /api/catalog/movie` | `/movie/popular`, `/movie/top_rated`, `/movie/now_playing` | `category=popular/top_rated/new`, `page=1..500` |
| `GET /api/catalog/tv` | `/tv/popular`, `/tv/top_rated`, `/tv/on_the_air`, `/discover/tv` | `provider=all/netflix/hbo/prime/apple/paramount`, provider-specific `category`, page |
| Movie list with `category=trending` | `/trending/movie/day` | Existing app credential, `language=zh`, true page |
| TV list with `category=trending` | `/trending/tv/week` | All platforms, existing credential, `language=zh`, true page |
| Movie/TV list with `query` | `/search/movie`, `/search/tv` | Escaped query, true upstream page, `include_adult=false` |
| `GET /api/catalog/movie/{id}` | `/movie/{id}` | `append_to_response=credits,external_ids` |
| `GET /api/catalog/tv/{id}` | `/tv/{id}` | Same detail extras, plus seasons |
| `GET /api/catalog/tv/{id}/season/{n}` | `/tv/{id}/season/{n}` | Series TMDB ID, season number |
| `GET /api/catalog/movie/{id}/platforms` | `/movie/{id}/watch/providers` | US availability only; deduplicated flatrate/rent/buy providers |
| `GET /api/catalog/platform/{movie\|tv}/{id}` | `/discover/movie`, `/discover/tv` | Category, page, local calendar; movie provider or TV network ID |
| `POST /api/catalog/sources` | Separate magnet provider | Typed source identity described below |

The core normalizes `title` versus `name`, release/first-air date, poster and
backdrop image paths, score, overview, genres, cast, seasons and episodes.
Missing metadata is optional. Posters use TMDB's image CDN; image failure shows
a placeholder without replacing the card or moving focus.

The provided API key is stored outside Git in private preview state, and as the
GitHub repository secret `FLICK_TMDB_TOKEN` for later Android builds. There is
no TMDB credential entry screen. Runtime environment or the private state's
`tmdbToken` overrides the CI-injected default `server.BundledTMDBToken`.
The core never returns the credential in settings, catalog responses or error
messages. The WebView only calls loopback APIs and canonical public artwork through a narrowly allowlisted, credential-free artwork endpoint; persisted metadata still stores canonical official image URLs.
The browser does not receive an authenticated TMDB request URL.

The TV browser has two filter levels: platform, then a category scoped to that
platform. Netflix uses network `213`; HBO popular uses `49`, while HBO/Max new
releases use `49|3186`; Prime Video uses `1024`; Apple TV+ uses watch provider
`350` in region `UA`; Paramount+ original series use network `4330`. Popular
lists use `popularity.desc`. New releases use `first_air_date.desc` and today's
`first_air_date.lte`; the supplied Netflix query has no vote-count cutoff, while
the other new-release queries use `vote_count.gte=5`. These conditions are sent
by the Go core to the chosen official or proxy TMDB host with the app's existing
TMDB credential. The browser only sends the allowlisted platform/category
identifiers to the loopback API.

Movie categories start with **今日热门**, followed by 正在上映 / 热门 / 高分.
The all-platform TV row starts with **本周热门**. New list views select trending;
returning to an existing list keeps its category, scroll and pages. Returning
to the all-platform TV filter selects weekly trending. Individual platform
filters keep their existing discover categories: TMDB's global trending list
does not imply a platform-specific chart. These additions use the application's
existing credential, not a key copied from a sample URL.

Metadata requests are cancellable and have a 12-second timeout, a 2 MiB response
limit, a 15-minute cache TTL, and a maximum of 128 entries / 10 MiB. The cache
contains metadata only and is independent of the Torrent piece cache.

## Detail platform entries

A horizontal platform row appears immediately before the cast. TV details reuse
their existing `networks` response without a second metadata request. Movies load
watch providers asynchronously after the detail page renders, using the shared
metadata cache. Movie availability uses the US market without displaying a
region label; absent US results do not fall back to or merge another
market. Provider presence describes regional availability, not a playback source
or a guarantee of free access.

Platform selection opens a category page with actual upstream pagination.
TV network IDs use `with_networks`. Movie watch-provider IDs use
`with_watch_providers`, `watch_region=US` and
`with_watch_monetization_types=flatrate|rent|buy`. These ID namespaces remain
separate. Categories cover popular/latest/documentary/animation; TV additionally
offers today, Monday-through-today, month-to-date premieres and returning series.
Existing home categories and playback-source choices are unaffected.

Only confirmation changes category. Up/Down connects platforms to episodes or
hero actions above and cast below. Nested title browsing preserves the platform
category, loaded pages, horizontal/vertical scroll and original detail focus.
Browser and desktop retain a return button; Android uses remote Back.
An empty platform response hides the row; a failed movie platform request offers
retry without blocking playback or the rest of the detail page.

## Pagination and TV interaction

TMDB supplies the actual `page`, `total_pages`, and `total_results`. The app
stops at the smaller of `total_pages` and TMDB's 500-page boundary. It never
simulates later pages by repeating page 1.

The UI appends the next page near the scroll bottom or on entry to the final
poster row. One list request runs at a time. It deduplicates by TMDB ID within
the active media kind, preserves existing DOM/focus/scroll on append, and uses
request generations plus cancellation on filter, query, kind or detail changes.
An explicit retry remains available after failure; scrolling does not create
an automatic retry loop. The load-more button is a fallback for pointer users.
Down at a pending page boundary transfers focus into the newly loaded row only
if the viewer has kept focus on the originating card.

Detail Back restores the same list, loaded pages, scroll offset and poster
focus. Search, platform/category rows, poster rows, season buttons and episode
rows use the shared TV focus router. Changing platform keeps focus on that
platform while loading its first category; Up and Down move between the
currently selected platform and category. The user can browse metadata and
select an episode without creating any media transfer.

## Magnet provider extension

Movie request:

```json
{"kind":"movie","tmdbId":157336}
```

TV request:

```json
{"kind":"tv","tmdbId":1396,"season":2,"episode":2}
```

TV always passes the **series TMDB ID**, never the season or episode record's
ID. Movie requests reject season/episode fields. TV episode requests require both; whole-series lookup may omit both.

Native lookup now follows the supplied `web_5 (2).js`: TMDB external IDs,
YTS + Torrentio for movies, and EZTV for TV. See [magnet lookup](magnet-sources.md).
`FLICK_MAGNET_SEARCH_URL` is an optional operator-configured provider override.
The core sends the identity as GET query parameters; the provider returns:

```json
{"items":[{"title":"Release name","magnet":"magnet:?xt=urn:btih:...","quality":"1080p","size":"2 GB","seeders":12}]}
```

Only magnet links are passed to the existing Torrent resolve -> video selection
-> fullscreen player flow. The optional override exposes at most 50 choices;
native lookup exposes its validated result set. Native lookup works without
this override. Provider errors retain usable
results and are reported individually. Search itself starts no media transfer.


## Verification, 2026-11-30

- `scripts/validate.sh`: Go contracts, JavaScript syntax and 22 JavaScript tests
  passed. `go test -race ./...` passed.
- Live TV provider/category requests for Netflix, HBO, Prime Video, Apple TV+
  and Paramount+ returned real TMDB records. In the browser, the visible first
  four titles matched the corresponding Go API response for all nine
  provider/category combinations. HBO popular and new-release filters and the
  Netflix new-release cutoff match the supplied query definitions.
- Live native TMDB movie pages 1 and 2 each returned 20 records with distinct
  leading IDs. The real catalog is marked `fixture:false`.
- Browser remote navigation loaded the next page on final-row entry; scrolling
  then appended another page, yielding 60 unique cards. Page 2 was requested
  once, old poster DOM survived, and automatic append preserved focus.
- Returning from a real movie detail restored the same card, scroll offset and
  60-card list.
- Searching `绝命毒师`, choosing season 2, and clicking episode 2 produced
  exactly `{"kind":"tv","tmdbId":1396,"season":2,"episode":2}`. The season
  response contained 13 episodes.
- Layout checked at 960x540, 1280x720, 1920x1080, and an Android-like mobile
  960x540 viewport. All navigation items remained visible, stage bounds matched
  the viewport and no body overflow or JavaScript page errors occurred.
- No Android build or 117 installation was performed for this catalog change.
  GitHub CI now injects the stored credential on the next requested Android
  build; this change did not trigger a build.

Explicit fixture mode remains deterministic even if a credential is present.
The fixture's metadata/source states are for UI checks and are not evidence of
magnet availability or playback.

TMDB references: [application authentication](https://developer.themoviedb.org/docs/authentication-application),
[popular movies](https://developer.themoviedb.org/reference/movie-popular-list),
[TV season details](https://developer.themoviedb.org/reference/tv-season-details).
