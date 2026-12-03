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
