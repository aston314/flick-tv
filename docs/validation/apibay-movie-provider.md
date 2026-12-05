# API Bay movie torrent source

Date: 2026-12-05. Added to the existing independent movie-index flow.

The API Bay request is `GET https://apibay.org/q.php?q=<IMDb ID>`; the `q`
value is the normalized IMDb ID resolved from TMDB external IDs. The new source
runs independently beside YTS and Torrentio, with its own loading, retry and
error status. It is movie-only; TV remains on the existing EZTV path.

The adapter accepts API Bay's JSON array, verifies each row's IMDb ID against
the request, rejects invalid info hashes, unescapes titles, maps seeders,
leechers, size and upload time, and constructs a magnet from the validated
info hash. The existing merge de-duplicates by hash and preserves the best
quality/seeder metadata.

The supplied API Bay URL was queried for `tt22084616`; its live response
contained matching IMDb IDs, info hashes, seeders, sizes and titles. Automated
tests use a controlled HTTP server and verify query construction, mismatched
ID/hash rejection, magnet generation, metadata, the provider-specific retry
route and movie-only enforcement. The UI test verifies the third index loads
independently while another fails and can retry without erasing successful
results.

Validation: `scripts/validate.sh` passes with **258** frontend tests, Go tests,
JS syntax, Python checks and whitespace validation. No APK was built or
installed for this provider addition.
