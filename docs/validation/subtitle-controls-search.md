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
| Chamgyoyuk / 참교육 (`tt34809853`) | S01E02 | 1 | 2 |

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

## GitHub and physical 117

[CI 46409936602](https://github.com/aston314/flick-tv/actions/runs/46409936602)
passed Go/WebView, upstream Rust and Android arm64 packaging at commit
`6af204f11ce1d58d3cf7ca561fbff3a2a8c3f9d5`. The exact APK was installed in
`tv.flick.local.debug.preview117` on the SHIELD / Android 11 / WebView 120.
The installed and local CI bytes both hashed to
`a8ec28a9831f30cb5352642cbfe675411960905eea53c7fcc0c9991b49617fb6`.
Current playback was closed through the normal Back path, with the transfer
list empty before backing up/restoring user data around debug-signature
replacement. The original non-preview package was preserved.

A generated 60-second H.264/AAC/SubRip test pattern supplied the native video
surface over a Range-capable ADB reverse tunnel. No media assets or subtitle
provider responses were patched into the APK. Its real subtitle download UI
sent `tt26545992`, season 1, episode 2, and language `chi`, displayed one result,
and focused that result. An actual ADB OK press downloaded/applied its 640 cues.
Native seek to 40.949 seconds displayed the first Chinese cue while paused.
The independent translation icon was reached with focus, opened with actual
OK, and translated the Chinese subtitle to English through HY.

Actual D-pad Down/OK changed original-first to translation-first. Both texts
remained visible; the translation's top was y=315.77, original y=342.46 (CSS
viewport 960×540). Closing the menu returned focus to
`player-subtitle-translation`. A settings GET confirmed `translation-first`
was saved. The new native Go adapter also returned one Chinese subtitle for
`tt34809853` S01E02, file `1962387217`.

After closing the test source and restarting the application, a fresh player
read `subtitleOrder:translation-first` and applied the corresponding overlay
class. The test then restored the user's original preferences, removed only
the acceptance history/poster, and restarted to the catalog. All 17 user
history entries remained. The temporary subtitle test server/tunnel were
removed and TalkBack remained off.

Temporary screenshots and the exact APK are under
`/tmp/flick-subtitle-controls-117-46409936602/`, including
`translation-first.png`. These fixtures verify subtitle acquisition, rendering,
focus and ordering; their test-pattern video/audio cannot establish episode
audio synchronization or torrent startup speed.
