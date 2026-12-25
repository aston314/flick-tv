# TV font readability audit

The review covers the shared Web UI: movie/TV browsing, library, details,
people, episode views, source dialogs, preparation dialog, player controls,
subtitle menus, settings, and downloader configuration.

## Changes

Sizes below use the existing logical TV canvas, with the current uniform
viewport scaling preserved.

| Information | Size after review |
| --- | --- |
| Sidebar text | 24px (previous change) |
| Section/dialog headings | 24px; player menu headings 20px |
| Poster/episode/torrent titles and ordinary menu actions | 18px |
| Detail and person overview | 18px |
| Dates, years, settings help, player status and buffer information | Mostly 16px |
| Dense torrent metadata and subtitle-result metadata | 15px |
| Torrent tags | 14px |
| Player timeline | 18px, with 76px time slots |
| Compact episode labels | 18px, with a 96px minimum grid column |

Compact progress circles keep their dimensions; their small labels increase
from 10px to 12px. Source-card metadata keeps compact leading so the two
secondary rows do not develop excessive spacing.

The intentional 38px translucent source quality label, its position and
opacity, focus styling, poster proportions, playback behavior, and user
subtitle-size preferences are unchanged.

## Validation

- `node --test ui/*.test.cjs`: 420 passed.
- `git diff --check`: passed.
- Local Go fixture preview; no local Android/APK compilation.
- Browser checks at 960×540, 1280×720, and 1920×1080, including mobile/touch
  landscape emulation. The final served stylesheet SHA-256 matches the file
  in the worktree.
- Browsing, details, library, person credits, episode cards, compact episode
  labels through episode 1000, and both downloader forms were inspected.
- Long torrent titles, multiple media tags, source progress, and download
  buttons fit without overlapping the large quality text. Unknown quality
  still produces no large label.
- The preparation dialog's three statistic columns and both actions fit at
  all three viewport sizes. The resume caption remains visible.
- Nine player menus were checked at each viewport in desktop and mobile
  contexts; no horizontal overflow was found and the final enabled control
  remained reachable. Additional menu variants were checked at 1280×720.
- Actual subtitle text and the subtitle-size preview still use the saved
  28px setting in the fixture; the menu wrapper's font does not override it.

This is browser layout and interaction evidence. It is not physical-device
distance/readability or playback evidence; this change has not been installed
on 117 as part of this audit.
