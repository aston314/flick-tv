# Subtitle controls and series search — 2026-11-30

The player now has separate selection, download and translation icons. The
translation panel offers original-first / translation-first ordering and
persists `subtitleOrder`. The selected original and translated cues, timing,
font/color and translation queue survive a visual order change.

## Search defect and correction

The local reference `/Users/aston/Downloads/subtitles.js` builds TV requests as
`episode-N/imdbid-SERIES/season-N/sublanguageid-LANG`. The application already
sent these parameters, but then incorrectly required `IDMovieImdb` in every
returned row to equal the series IMDb ID. That field identifies an episode.
As a result, correct series results were discarded after successful requests.

For example, the real request
`https://rest.opensubtitles.org/search/episode-2/imdbid-26545992/season-1/sublanguageid-chi`
returns `IDMovieImdb:32752613`, `SeriesIMDBParent:26545992`, season 1, episode 2.
The corrected adapter matches the parent. Movie ID checks remain strict, and
known wrong series/seasons/episodes are rejected. Missing season/episode values
can be derived from filenames/releases, following the reference plugin. Missing
parent metadata is scoped by the original provider query instead of comparing
its episode ID to the series. Numeric and string ID fields are accepted.

Real requests through the corrected Go `/api/subtitles/search` returned:

| Series | Episode | Chinese | English |
| --- | --- | --- | --- |
| Lanterns (`tt26545992`) | S01E01 | 1 | 7 (direct provider probe) |
| Lanterns (`tt26545992`) | S01E02 | 1 | 6 |
| Breaking Bad (`tt0903747`) | S01E02 | 2 | 14 |

File `1962573127` downloaded through `/api/subtitles/download` as UTF-8 SRT:
640 cues, 30,385 characters, with Chinese text. The real-data browser player
opened its language/download UI with `tt26545992`, season 1, episode 2, showed
the one Chinese result and applied it. Its first cue at 40.749 seconds was
rendered by setting the overlay clock to that cue. The media under this check
was a six-second test pattern; this is subtitle acquisition/rendering evidence,
not a claim of episode audio synchronization.

## Local checks and browser

Go tests, Go race checks, go vet, JavaScript syntax and 42 Node tests passed.
Added regression cases use the real parent/episode ID relationship, numeric
IDs, missing season fields, mismatched parents/episodes, direct translation
entry/return focus, persistent order and canvas/DOM separation.

At 960×540 mobile emulation, original-first SRT placed original at y=345.18 and
translation at y=378.32; translation-first placed translation at y=345.18 and
original at y=371.86. The text contents did not change. All ten web control
icons remained inside the player, ending at x=931.5. The independent A/文 icon
has an accessible name and no focus tooltip.

The ASS fixture kept its authored yellow italic original while the real HY
translation moved above it. The canvas remained visible, and the DOM reserved
50.4 logical pixels while in translation-first bilingual mode. The previous
original-first layout continues to reserve space above the translation.
