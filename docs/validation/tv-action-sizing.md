# TV action sizing · 2026-12-04

Shared page actions now use 18px text, 24px icons and 50px minimum height
on the existing 1280×720 logical canvas. Detail playback/torrent actions use
20px text, 26px icons and 56px height. Resource filters use 48px height.
The header search control is 52px with a 28px glyph. Library/torrent management,
settings choices, actor tabs, text-only actions and dialog actions share the
corresponding page sizes. The already enlarged QR dialog retains its 19px
action text and 52px height.

Icon/text content uses an inner flex span, with top vertical alignment to avoid
inline baseline space increasing the button height. The icon has a fixed
non-shrinking box; text remains centered and can ellipsize when constrained.
Source icons use a 2-unit stroke. Control gaps leave room for existing focus
rings without changing element dimensions on focus. Colors and canvas scaling
remain unchanged.

TV torrent filters form two rows of four controls. Their directional route
follows the visible columns, bounds Left/Right at row edges, connects Up to
Refresh, and connects Down to resource cards. Up from the first resource row
returns to the nearest control in the lower filter row. Movie source filters
retain their single flexible row.

The user explicitly requested that player control-bar buttons retain their
current appearance. No player control CSS, SVGs or player code were changed.
Computed browser measurements remain 60×60 for Play/Pause, 54×54 for other
control-bar buttons and 26×26 for their glyphs. The enlarged shared dialog
button rule is scoped to dialog layers and does not reach the player layer.

## Verification

- `scripts/validate.sh`: Go tests, JS syntax, all 172 frontend tests, three
  Python tests and whitespace checks passed. A focused regression covers
  movement through both TV resource-filter rows and returning from cards.
- Shared Go fixture preview: 32 checks passed at each of 1280×720 desktop,
  960×540 mobile/touch with an Android host stub, and 1920×1080 desktop.
- Checked movie/TV lists, collapsed/expanded search, phone QR, movie/actor
  details, movie/TV resource dialogs, filter options, library management,
  torrent management/input and settings choices for horizontal overflow.
- Checked search entry, hidden Clear skipping, QR/filter/source/setting Back
  restoration, filter row boundaries, resource-to-filter return, visible
  settings focus, primary-action content centering and stable focused sizes.
- Screenshots inspected for the TV source dialog and Android-style movie
  detail. The Android host stub also retained the hidden detail Back toolbar.

This is browser UI evidence. No APK was built locally, no version tag was
created, and 117 was not operated or updated during this change.

## Preview.30 on 117

The subsequent requested device verification used tag `v0.1.3-preview.30`,
commit `ea09d09295155d2a3b7d823a01293025bf00e6b8` and
[GitHub Actions 47154533247](https://github.com/aston314/flick-tv/actions/runs/47154533247).
All three CI jobs passed. VersionCode 32 was installed with `adb install -r`
over versionCode 31, retaining the package and signing identity. Existing app
files/preferences were backed up before installation; no app data was cleared.

The APK is 49,279,888 bytes, SHA256
`2b1b12f0c9567aedb4241a7825ca1a23ba0d771fabf91b2f8d97605142715638`.
Downloaded bytes and manifest passed SHA256SUMS, source-commit, size, package,
version and previous-certificate comparisons. No APK was compiled locally.

SHIELD Android TV / Android 11 / WebView 120.0.6099.230 reports a 960×540
viewport. It was initially asleep without active playback, then woken for
acceptance. The exact installed bundle passed 27 device checks covering
movie/TV pages, search, actual generated QR, detail actions, source filters,
management and settings. ADB D-pad key events verified both filter rows,
Left/Right boundaries, entry to actual resource cards, returning to the lower
filter row, management entry and Back restoration. The real TV torrent search
returned 47 results. No source was started, no deletion confirmed, and no
setting changed during this UI acceptance.

Device measurements confirm primary actions at 20px/26px/56px, resource
filters at 18px/24px/48px, header search at 52px with a 28px glyph, and player
control boxes unchanged at 60×60 and 54×54 with 26px glyphs. The latter were
measured using the existing player markup in a temporary hidden probe; this
is control-layout evidence, not a new playback test. Temporary review globals
and the probe were removed. Movie detail, QR and TV resource screenshots were
visually inspected; captured error logcat contained no AndroidRuntime errors.

Device evidence and exact APK are in sibling
`flick-tv-validation/20261204-preview30/`. The application is left on the
movie detail page for user inspection.
