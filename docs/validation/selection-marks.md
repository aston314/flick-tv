# Shared selection marks

Date: 2026-12-05. Code after preview.37; not installed to 117 during this change.

The online picker used SVG after its initial fix, while player menus and batch
management still appended a font-dependent check character. All application
selection marks now share `selection-mark.js`: a 24×24 SVG view box, 2.5-unit
stroke, round caps/joins. Contexts size this same artwork to their existing
control rather than changing control-bar button dimensions.

Coverage: cached/native embedded subtitles, downloaded subtitles, audio tracks,
speed, video quality, translation mode, bilingual order, translation target,
subtitle download language, settings choices, library/continue-watching/title
batch selection, torrent task batch selection, online site/version/line choices
and multi-file torrent checkboxes. A source scan of application JS/CSS/HTML and
Android UI found no remaining literal check characters or old CSS check drawing.
Third-party vendor files are excluded from that claim.

Menu labels reserve a fixed right-hand slot so toggling selection does not
change text width or row height. Long subtitle labels and preview text share
the left column; the mark centres against the complete row. ARIA pressed/checked
states carry selection independently from the decorative SVG. Player button
accessible labels strip markup before serialization. Native checkbox inputs
retain their interaction and focus targets; SVG visibility follows `:checked`.

## Verification

- All 252 frontend tests pass. Existing quality-selection assertions now check
  semantic selection and SVG presence while retaining the native-command and
  playback-position checks. Go tests, Python checks and JS syntax pass through
  the standard validation script.
- Actual menu rendering at 960×540 mobile context, 1280×720 and 1920×1080 verifies
  speed, quality, audio, subtitles, translation settings, translation language
  and download-language menus. Every selected row has one SVG; unselected rows
  have none. Marks are vertically centred and selecting another track preserves
  the long subtitle row's height. These use controlled track data, no playback.
- Browser fixture settings, library and torrent management verify selected
  SVGs plus deselect/reselect updates. Settings mark centre offset is zero.
- A controlled multi-file resolve exercises the real app checkbox rendering:
  selected/unselected icon visibility and checkbox centre offsets (0,0) pass;
  Down routes from file 1 to file 2 and Cancel closes the dialog. It starts no
  torrent or media playback.

Local browser script is in sibling
`flick-tv-validation/20261205-selection-marks/`. Android native rendering remains
separate from these browser and controller checks.

Implementation commit `bada51a` passed
[GitHub CI 47462236352](https://github.com/aston314/flick-tv/actions/runs/47462236352):
Go/WebView, pinned TorrServer and Android build/content/identity checks. This
branch build did not publish a preview release or install an APK to 117.
