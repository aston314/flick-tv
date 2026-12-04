# Native magnet lookup from TMDB identity

Reference behavior: the user's local `web_5 (2).js`, in particular
`resolveEztvImdbId` (line 12261), `buildEztvApiUrl` (12298),
`openEztvTorrentAll` (14109), `resolveMovieTorrentImdbId` (16553),
`requestMovieTorrentDetails` (16918), and the movie/EZTV modal builders.
This adapter reproduces the lookup, merge and grouping behavior without
loading the Lampa plugin or its unrelated playback/download features.

## Lookup

The page sends `{kind, tmdbId}` to `/api/catalog/sources`. An episode click also
sends the **series** TMDB ID plus `season` and `episode`; a whole-series lookup
may omit both. A partial season/episode pair is rejected. In the core:

1. Resolve `/movie/{id}/external_ids` or `/tv/{id}/external_ids` through native
   TMDB, with the existing private credential and `language=zh`.
2. Movie: query these two providers concurrently:
   - `https://proxy.aston.rocks/api/v2/movie_details.json?imdb_id=tt...`
   - `https://torrentio.strem.fun/providers=thepiratebay,yts,eztv,1337x,torrentgalaxy|sort=quality/stream/movie/tt....json`
3. TV: query `https://eztvx.to/api/get-torrents?imdb_id=...&limit=100&page=1`,
   using the numeric IMDb suffix. Fetch the remaining pages with up to four
   concurrent requests, matching the source script. Every populated page's
   response IMDb ID must match the requested series. Keep valid pages when
   another page fails and report a partial result.
4. Normalize hash/magnet, release name, quality, codec, release type, audio,
   bit depth, seeders, peers, size, date and season/episode. Preserve an explicit
   episode zero as a season pack. Torrentio's metadata supplies provider,
   reported seeders and size; only streams with a valid infoHash become magnets.
5. Deduplicate by canonical hash, merge source badges and retain the highest
   reported seeder count. Movie qualities sort descending, then seeders/date.

Search only retrieves JSON metadata. It never starts a Torrent or writes media.
The existing manual magnet path remains independent.

The fixed provider URLs come from the supplied script. `FLICK_MAGNET_SEARCH_URL`
remains an optional override for a custom provider, rather than a requirement
for native lookup.

## Display and playback handoff

Movie results use quality group headings (2160p, 1080p, 720p...) and two-column
resource cards. TV results use season/episode/pack group headings, with the
clicked episode as the initial filter and matching season packs retained.
Filter buttons expose season, episode, resolution, codec, release and provider;
episode order can be reversed. Cards show the release filename, size, reported
seeders/peers, audio/bit depth where available, and source/quality badges.

Changing a filter rebuilds only the resource results. The filter options have
an explicit TV focus route; Back dismisses the options before returning from
the detail. Loading and provider failures are visible, and one failed movie
provider does not erase the successful provider's results.

The current movie picker discovers its configured providers from
`GET /api/catalog/source-providers`, then requests
`POST /api/catalog/sources?provider=yts` and `?provider=torrentio` independently.
The first completed provider is immediately selectable while the other retains
its own loading indicator. Each failed provider has a separate Retry action,
which leaves the successful provider's data and requests untouched. The custom
`FLICK_MAGNET_SEARCH_URL` configuration instead exposes one `custom` provider,
so it is not fetched twice. Existing combined JSON clients and EZTV keep their
original route semantics.

Successful individual provider results share the existing bounded five-minute
source cache; errors are never stored as successful empty responses. Provider
status includes a sanitized error code and elapsed milliseconds. Timeout,
connection failure, interrupted response and HTTP errors remain distinct; no
provider body, URL or TMDB credential is exposed in diagnostics.

Late providers merge duplicate hashes, source badges and reported seed counts.
Already displayed entries keep their relative order within their quality group;
updated seed counts do not shuffle the selected resource. Hash-based focus IDs
survive new quality groups. Filters and open option panels are retained, and the
selected resource remains at its visible vertical position while results grow.
Closing/replacing the picker, leaving the detail or switching to online sources
cancels both requests and rejects old callbacks. Searching only reads metadata.

Clicking a card passes the magnet into the existing video-selection dialog
while keeping the detail page and result list. Cancelling restores the clicked
resource's focus. After video selection, the existing fullscreen player and
bounded Torrent cache lifecycle remain authoritative. Bulk download, remote
streaming, external players and Lampa's batch-download controls are excluded.

## Bounds and provider correctness

Each provider request has a 15-second timeout and a 4 MiB JSON response limit.
A native source lookup has a 45-second overall context. EZTV reads at most 50
pages and marks capped/failed pages as partial. Successful complete source
responses have a five-minute cache, bounded to 32 entries / 10 MiB; incomplete
provider responses are not cached as complete. Cancellation propagates to
provider requests. No TMDB credential is passed to a resource provider.

The reference script validates IMDb fields only. Live testing found that EZTV
returned 77 `Breaking Brad` records under Breaking Bad's IMDb ID. The adapter
additionally checks TV filenames against TMDB's original/localized title and
alternative titles, rejects mismatches, and reports the number ignored. This
prevents that known bad index response from being shown as Breaking Bad.
Provider metadata and reported seeders still do not prove file contents,
current peer availability, or successful playback.

## Validation (2026-11-30)

- Live TMDB `movie/157336` mapped to `tt0816692`; YTS returned three Interstellar
  releases grouped into 2160p, 1080p and 720p. Torrentio failed to connect from
  this environment; the three YTS results remained available and the UI
  displayed Torrentio's failure.
- The Last of Us (TMDB 100088), season 1 episode 2: live lookup returned
  182 validated EZTV entries for the series; the initial episode/pack filter
  displayed 21 choices. Reset exposed season/episode groups across both seasons.
  Two unrelated filename records were excluded. Breaking Bad lookup excluded
  all 77 incorrectly indexed Breaking Brad records.
- Live TV identity mapping, EZTV metadata and the known title-mismatch guard
  were checked. Unit tests cover multi-page loading, IMDb mismatches, episode
  and pack identity, mixed numeric/string fields, hash deduplication, partial
  provider failure, and correct codec parsing.
- Browser checks cover grouped cards, filters, reset, season/episode defaults,
  filter Back, and magnet handoff to a mocked video-selection dialog with focus
  restoration. That mock is a contract check; it does not prove media playback.
- Android CI/build and physical 117 playback are outside this Web validation.
