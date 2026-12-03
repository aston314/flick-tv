# Episode status icons · 2026-12-04

The TV showed an outlined Unicode triangle for aired episodes and a much
smaller clock glyph for upcoming episodes. Both now use a 36×36 inline SVG
box with the same 10-unit circular outline, 1.7-unit stroke and restrained
filled disc. Aired episodes show a filled, optically centered triangle;
upcoming episodes show clock hands. Aired icons use the existing muted color
and cyan on row focus; upcoming icons retain gold, including on focus.

The status mark remains decorative inside the episode button, with no new
focus target. The existing air-date gating, upcoming label, click guard,
thumbnail/progress and episode navigation remain unchanged. Player controls
were not modified.

Validation:

- Source checks passed, including Go, 172 frontend tests, three Python tests
  and whitespace checks. Existing upcoming-date tests retain the click guard.
- The exact icon markup/style was temporarily applied to the already open
  Tulsa King season 4 page on 117 / preview.30, Android 11 / WebView 120,
  without navigating or changing playback/data. Before/after focus remained
  episode 9 and page scroll remained 386 logical pixels.
- All ten episode icons measured 36×36. Both circles measured 22.5 rendered
  pixels on the 960×540 WebView. ADB Up/Down between episodes 9 and 7 verified
  the cyan aired focus and gold upcoming state without a new focus stop.
- Before/after screenshots were visually inspected. The temporary style
  removes itself when the current episode grid is replaced or left; reentry
  uses the installed bundle again. No APK build or version change occurred.

Temporary screenshot/measurements are in sibling
`flick-tv-validation/20261204-episode-icons/`. A future GitHub APK is required
to make this preview permanent on the TV.
