# Movie platform network artwork — 2026-12-24

Superseded by [original provider artwork and square movie buttons](movie-platform-square-logos.md)
after the user reviewed debug 210. The runtime mapping and alternate-image
retry were removed; the snapshot remains as historical evidence and regression
input for preserving each provider's original artwork. The notes below record
the earlier implementation, not the current display policy.

Movie availability still comes from the configured US watch-provider result.
Only artwork for explicitly verified provider identities changes. IDs, names,
ordering, deduplication, market and discover queries retain their existing
provider semantics. TV details continue to use their returned networks.

## Live evidence

Read-only requests through 117's existing catalog adapter returned real TMDB
metadata (`fixture: false`). The relevant provider/network samples, source
paths and verification date are retained in
`core/internal/server/testdata/platform-network-logos.json`. No credential is
included in the fixture or application source.

| Movie provider IDs | Brand | Network ID | TV detail sample |
| --- | --- | --- | --- |
| 8, 1796 | Netflix | 213 | 66732 |
| 9, 2100 | Amazon Prime Video | 1024 | 76479 |
| 350 | Apple TV | 2552 | 95396 |
| 337 | Disney Plus | 2739 | 82856 |
| 15 | Hulu | 453 | 69478 |
| 1899 | HBO Max | 3186 | 110492 |
| 2303, 2616 | Paramount Plus | 4330 | 103516 |
| 386, 387 | Peacock | 3353 | 120998 |

Movie samples include 157336, 299534, 1184918, 1234821, 1242898, 950387 and
603692. All eight selected `w154` network PNGs returned HTTP 200 on the
development host. Images ranged from 2,639 to 9,453 bytes.

The official API descriptions distinguish
[network identity](https://developer.themoviedb.org/reference/network-details)
from [per-country movie availability](https://developer.themoviedb.org/reference/movie-watch-providers).
The display mapping does not substitute network IDs into provider requests.

## Request cost and fallback

The twelve bindings and eight image paths are checked-in metadata. Opening a
movie does not perform a separate network lookup for each logo. A binding
requires the provider ID and its verified name (case-insensitive after normal
name trimming). Unknown IDs/names, stores and add-on channels retain their
original provider images; name substrings do not imply a match.

Subscription tiers sharing a brand retain their distinct provider entries,
names and IDs even when their preferred brand artwork is the same. Amazon
Video (10), Apple TV Store (2), Paramount+ Amazon Channel (582), HBO Max Amazon
Channel (1825) and Apple TV Amazon Channel (2243) are not mapped to the parent
service's network artwork.

Mapped entries retain the original `w92` image as `logoFallbackUrl`. If the
preferred network image fails, the UI attempts that original once while
keeping the existing loading ring, button background and focus. If both fail,
the platform name is shown. A successful first image never fetches the
fallback. This also provides recovery if a pinned network image is removed;
updating a changed network logo remains a reviewed metadata change.

## Checks

- Full Go race tests and `go vet` pass with Go 1.25.7.
- HTTP tests confirm one cached movie availability request; no network-detail
  fetch is introduced. Data tests match all twelve bindings to the live
  evidence and cover unmapped stores/channels, renamed IDs, original-image
  fallback, provider ordering and separate subscription plans.
- All 420 UI tests pass, including preferred-image failure, cached failure,
  original-image success and final name fallback.
- Chrome preview displays all eight actual network logos at 1280×720. At
  960×540 Android-like mobile emulation, the row scrolls its last focused
  platform into view without document overflow. At 1920×1080, a held fallback
  image retains loading, then clears it without changing button size or focus.

The live metadata reads did not change playback or settings on 117. This
change has not been packaged or installed on that device; it still runs
debug build 209.
