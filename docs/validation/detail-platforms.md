# Detail platform navigation — 2026-12-15

Added platform entries before the cast in movie and TV details. TV reuses
TMDB networks; movie providers use one explicit US market. The visible JustWatch
attribution text and region labels were subsequently removed at the user's request. The reference
plugin was reviewed as source only; its Lampa
runtime and cross-market merge are not used.

Evidence:

- Official TMDB reference pages for TV details, movie watch providers and
  movie/TV discover were inspected. A live authenticated TMDB request was not
  part of this validation; upstream behavior is covered by HTTP mocks.
- `scripts/validate.sh` passed: all Go tests, JavaScript syntax, 412 UI tests,
  four Python checks, formatting and whitespace.
- Focused Go race tests passed for normalization, metadata cache, provider
  market separation, discover ID namespaces, pagination and calendar filters.
- UI tests cover stale replies, explicit retry, focus preservation, category
  confirmation, search isolation, empty rows, and nested Back restoration.
- Chrome fixture preview checked movie 157336 and TV 1396 at 1920×1080 and
  1280×720 desktop sizes, plus 960×540 Android-like mobile emulation. No
  horizontal document overflow or runtime errors were observed.
- Keyboard arrows moved platform → cast → remembered platform and platform →
  episodes. Categories only changed on Enter. Detail → platform → title →
  Back twice restored the same DOM nodes, focus and scroll positions.
- A fixture page loaded page 2 without replacing earlier cards. An injected
  request failure showed Retry and recovered without losing existing content.
  A synthetic logo retained its aspect ratio; a failed logo hid its image and
  kept the platform name. Android platform pages omitted the return button.

These are source and browser checks. No local APK build, 117 installation,
physical remote test or formal release was performed for this feature.
