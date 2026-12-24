# Original movie provider artwork and square buttons — 2026-12-24

Superseded by [TV-only detail platforms](tv-only-detail-platforms.md): the user
subsequently chose to remove the movie detail platform section entirely.
The notes below describe debug 211 and its preceding implementation.

The user asked to restore movie watch-provider images after reviewing debug
210 on 117. Its screen showed square service icons centered inside much wider
white buttons, leaving excessive side space.

Movies now return the original provider `logo_path` at TMDB `w92`, with no
provider-to-network artwork mapping or alternate-image retry. Provider IDs,
names, ordering, availability and browsing still follow the original movie
contract. TV details retain their own `networks` artwork at `w154`.

Movie buttons containing logos are 64×64 CSS px, with no inner padding. The
image occupies the 62×62 area inside the existing border and preserves its
aspect ratio. Rounded image corners match the button; the outer focus ring is
unchanged. TV logo buttons remain 114×64 with their 76×40 logo area. The shared
loading ring remains centered and hides on load/error. Failed or missing
images display the provider name using the existing text-button layout.

Checks:

- Read 117's current screen before editing; the device was not reinstalled or
  its preferences changed for this work.
- Full Go race tests and all 419 UI tests pass. Movie normalization tests cover
  the original artwork of all twelve formerly mapped provider identities,
  store/channel identities, ordering and separate subscription plans.
- Chrome preview at 1280×720 uses actual `w92` provider PNGs. All eight image
  boxes fill their square buttons without distortion; the TV sample retains
  its horizontal layout.
- At 960×540 Android-like mobile emulation, a 16-item row scrolls the last
  focus target into view, bounds Right at the end, and moves Left normally.
  There is no horizontal document overflow.
- At 1920×1080, releasing a held logo hides its loading ring without changing
  the 64×64 button size or focus. Failed and missing images show their names.

These are source and browser checks. The installed 117 build remains debug
210 until a subsequent GitHub build and device installation.
