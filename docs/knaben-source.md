# Knaben v2 torrent metadata source

The independent movie/TV source uses the documented public GET
[`/v2/search`](https://knaben.org/api/v2/) at `https://api.knaben.org`.
Knaben searches use the configured domestic video metadata proxy first (https://cf.aston.rocks/), with bounded direct fallback only on an invalid or failed response; valid empty responses do not trigger fallback. Both routes share the original request budget. No media or torrent payload is proxied. On 2026-12-30 the authorized open-animation Big Buck Bunny movie query returned identical 17 metadata rows on both routes (~0.8 s).
The provider discovery endpoint exposes Knaben alongside the existing sources;
custom provider mode and the older no-provider aggregate endpoint retain their
original contracts. Search retrieves index metadata only: it never creates a
torrent, fetches a torrent file, contacts a peer, or reads media bytes.

## Identity and limits

- The existing TMDB detail request uses one shared cache entry (15 minutes),
  including `credits,external_ids,alternative_titles`. Sources reuse its
  validated IMDb ID. The legacy external-ID endpoint is only a cold-cache
  fallback, and regional playback uses the identical detail cache key.
- Knaben's v2 response has no verified IMDb identifier: query the original
  TMDB title and at most one distinct official alternative/localized title.
  Use the documented movie (3000000) and TV (2000000) categories. Do not send
  arbitrary index-derived names, user text, or IMDb IDs as title searches.
- Accept only correct category, valid canonical infohash (matching magnet hash
  when present), exact title token prefix and movie release year, or explicit
  TV season/episode/pack markers. Ambiguous episode ranges, conflicting
  duplicate season/episode identities, other work names, unverified movie
  years and mismatched categories are skipped. A TV work sharing exactly the
  same title without a year cannot be fully disambiguated by Knaben metadata
  alone; no promise of playback or exact file identity is made.
- Maximum two sequential queries per independent provider request, one page
  of 150 results each, response limits and shared bounded HTTP retry/timeout
  handling; cancellation is inherited from the source dialog. More results
  are intentionally truncated with a notice. Partial/failed requests are not
  cached as completed; successful results retain existing five-minute cache.
- The `dead` flag retains zero-count entries rather than declaring them
  unplayable. Reconstruct magnets using the validated hash and existing
  known tracker configuration, not arbitrary index-provided URLs/trackers.

## Count semantics

`seeders`/`peers` are raw index reports. If present, `liveSeeders`/
`livePeers` are Knaben observations; `lastSeen` is a timestamp when the
index last saw the record, **not** evidence of actual playback, measured
throughput, or a guarantee of a currently reachable peer. Use observed counts
only when that timestamp is within 24 hours (allow five minutes of clock
skew). Otherwise retain the raw reported pair and label old entries explicitly
as stale. Missing counts remain unknown, not zero. Same-hash merges prefer
recent observations over raw counts (including a valid observed zero); raw
counts cannot overwrite them merely because they are numerically larger.
Do not mix observed/reported peer values in one pair.

## Metadata-only validation

On 2026-12-30, legal Ubuntu Linux and CC BY Blender open-animation title
searches confirmed the v2 response structure: `hits`,
`total:{relation,value}`, `title`, `hash`, `magnetUrl`, `bytes`,
`categoryId`, `trackerId`, `seeders`, `peers`, `liveSeeders`,
`livePeers`, RFC3339 `lastSeen`/`date`. Example Ubuntu raw vs observed
seeders were 102 vs 112 and 61 vs 52. The final movie-category search query,
including `s=150&dead=`, returned 17 Big Buck Bunny metadata hits in 0.878 s
and 31 Sintel hits in 1.289 s. One row reported raw seeders 1, observed 0;
another raw 1, observed 5. These counts demonstrate why numeric maximum is
not a trustworthy merge policy. No video/audio or torrent payload was read.
Synthetic Go fixtures cover identity/cache, strict classification, duplicate
conflicts and count semantics; browser/JS fixtures verify independent response
and focus behavior rather than real playback.
