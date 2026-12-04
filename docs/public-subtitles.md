# Public subtitle search and download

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
