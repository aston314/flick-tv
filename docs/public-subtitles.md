# Public subtitle search and download

## IMDb supplement: SubtitleDB

The existing legacy search/download route below remains available. With an IMDb
identity, the download menu also sends an independent search request containing
`provider: "subtitledb"` to `/api/subtitles/search`. Both requests start together;
each appends its results when ready. A slow or failed provider does not withhold
the other provider's results, replace existing result buttons, move focus or reset
the result scroll position. A new search, language change, menu close or playback
change cancels both requests. Selecting a result cancels outstanding searches.
Manually edited titles and playback items without IMDb keep the existing search.

The Go adapter uses these upstream GET routes:

- Movie: `https://api.thesubtitledb.org/v1/by-imdb/{ttID}`.
- Series: the same route with `/season/{season}/episode/{episode}`. Season zero
  is retained for specials, and series identity is never replaced with a movie
  title lookup.
- Parameters: `lang` and `limit=30`; up to four configured languages may run
  concurrently. Only the first page is requested; up to 60 results are retained.
  The menu displays up to 30 rows per provider so a fast source cannot fill
  the entire list before the supplementary source responds.
- Language codes include `zh` (simplified), `zt` (traditional), `en` and `pb`
  (Brazilian Portuguese). Returned languages must match the requested code.
- Download: `https://api.thesubtitledb.org/get/{numericID}`. The page supplies an
  allowlisted provider and a numeric ID, never a download URL or hostname.

No personal key is required for these lookup/download routes. A 404 is an empty
result; invalid JSON, a missing subtitle bucket or a conflicting IMDb identity
is a source failure. Partial language failures retain successful results.
Only supported SRT/ASS/SSA/VTT text entries are offered. SubtitleDB's source
encoding metadata describes the uploaded file; its download endpoint returns
UTF-8, including the verified original GB18030 Chinese SRT sample. Existing
download limits, retry policy, text validation and overlay/translation apply.

Every result carries its provider. SubtitleDB does not supply the legacy
download-count/hash-match metadata, so no download count or file-hash match is
invented. Provider names are shown on result rows. Download cache and lock keys
include the provider, and remembered file choices include provider identity;
old records without a provider continue to identify the legacy source.

Verified on 2026-12-09 through the actual Go search/download handlers: Interstellar
`tt0816692` simplified Chinese (20 supported entries), traditional Chinese
(8), and Game of Thrones `tt0944947` S01E01 English (30 on the first page) and
simplified Chinese (20). A subtitle from each query downloaded successfully,
covering ASS and SRT. These were computer-side checks, not 117 playback or
subtitle-synchronization measurements. Run the opt-in check with
`FLICK_TEST_SUBTITLEDB=1 go test ./core/internal/server -run TestSubtitleDBLiveLookupAndDownload -count=1 -v`.

Source contract:
`https://github.com/thesubtitledb/subtitledb-integrations/blob/main/packages/core/src/client.ts`.

## Xunlei and Shooter Chinese supplements

Xunlei and Shooter run as independent supplementary title searches when the
source item is a non-Chinese original and the selected subtitle language is
Simplified or Traditional Chinese. OpenSubtitles remains first in the result
list; these rows append after its results and retain their provider identity
through download.

Movies keep the existing title-only query. For TV, a request must identify one
episode with a nonnegative season (including specials in season zero) and a
positive episode number. The app adds an `SxxExx` marker to the title sent to
both providers, following the reference implementation's Xunlei episode query
format. An already supplied `SxxExx` or `NxNN` marker is preserved. Series
requests without a concrete episode are skipped so a broad show-level search
does not mix subtitles from different episodes.

Neither provider requires an IMDb ID or user API key. The distinct
OpenSubtitles.com v1 API remains unused. Gestdown's documented external-ID
route uses TheTVDB, not IMDb; Subtis IMDb support was not confirmed, so neither
was added.

## Existing legacy source

The supplied `Downloads/subtitles.js` plugin (version 1.0.19) searches
`https://rest.opensubtitles.org/search` and builds subtitle downloads from
`https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/`.
Neither request requires a personal API key. `subtitles_public.go` adapts that
flow in the Go core; the upstream Rust subtitle client stays unchanged.

Search paths use `imdbid-<number>` or `query-<title>`. Series paths also include
`episode-<number>` and `season-<number>`. Language aliases map `zh` to `chi`
and `en` to `eng`; the configured language order takes priority over provider
ranking. For movies, `IDMovieImdb` must match the requested movie. For series,
the request contains the **series** IMDb ID while `IDMovieImdb` in each row
identifies the **episode**. Match the series against `SeriesIMDBParent` instead.
Reject known conflicting parents/seasons/episodes; when season or episode
fields are missing, derive them from the release/file name as the supplied
`subtitles.js` does. Rows with no parent field remain scoped by the provider's
IMDb/season/episode query. Library `show` and `series` kinds also use the TV
path. Season and episode parameters are independent, and a filename cannot
overwrite known TMDB episode context.

TMDB source selections pass original title, IMDb ID and episode context to
the player. History persists that context so reopening a library item can use
the same identity. Manually entered magnets fall back to their parsed title
and episode. Editing the search title switches to a title search.

Downloads use the numeric `IDSubtitleFile` plus `.srt`, never a URL supplied by
the page. The provider returns UTF-8 text. Gzip files are expanded with an
8 MiB limit, and non-subtitle/HTML responses are rejected. Decoded downloads
are cached separately from Torrent pieces, with a 32 MiB disk budget and a
30-day reuse period.

Downloads have a 45-second total request budget, with at most two upstream
attempts of 20 seconds each. A transient connection failure, timeout, 408,
429 with a short declared delay, or 5xx may retry once after a bounded wait.
Long Retry-After values are returned to the client; permanent 403/404 and invalid
subtitle text are not repeatedly downloaded. Search keeps its existing timeout.
Only the same file shares a cancellable lock; different files may use two bounded
network slots. Valid same-file cache results are reused after a concurrent download.
The UI prevents duplicate clicks while keeping the selected row focused, and
aborts downloads on closing/changing the menu or playback session.

Failures carry distinct `subtitle_timeout`, `subtitle_network`,
`subtitle_upstream_http` or `subtitle_invalid_subtitle` codes, attempt counts and
upstream status/Retry-After where applicable. Cache reads report zero network
attempts. Sanitized attempt/result logs record category, upstream status, timing
and cache use, without subtitle text, URLs, cookies or upstream response bodies.
This makes a subsequent first-failure/second-success incident diagnosable; no
specific historic timeout is inferred solely from a second click succeeding.

The subtitle icon opens local selection, embedded text/PGS tracks, visibility,
delay and size. The download icon opens a named language list, then immediately
searches that language. With an IMDb ID the download panel has no keyword
editor; manually added videos without an ID retain a title fallback. The
default download language is also a selectable settings list. Successful
downloads are applied and become selectable for the current video session.
Text is rendered by WebView; selected image tracks stay on libmpv. Translation
has its own control-bar icon and does not require opening subtitle selection.

Control visibility depends on activity time rather than input device. During
playback or buffering after the first frame, the controls hide after three
seconds without interaction. An open menu or paused player retains controls.
The first remote direction/OK press wakes hidden controls without triggering
its old focused action.

On 2026-11-30, a real request for `tt0816692` with `zh,en` returned 54 results.
File `1958488704` downloaded as a UTF-8 SRT containing Chinese cues. These are
provider connectivity observations, not guarantees for every title or network.
