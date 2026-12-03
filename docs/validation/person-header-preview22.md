# Actor header and focus return · preview.22

Date: 2026-12-03. Remove the redundant “演员资料” label above the actor name;
the name now aligns with the portrait top. Actor movie/TV tabs and biography
toggle reuse the same header-reveal calculation as title-page hero actions.
When focus returns from the works grid, restore scrollTop 0 if the target fits
from the top; a long expanded biography keeps its control visible. Works and
wheel scrolling retain their own positions, and nested work details still
restore their original card rather than forcing a jump to the page top.

Browser evidence at 1920×1080, mobile/touch 960×540 and desktop 1280×720:

- Robert Downey Jr.: Down through the works grid reached scrollTop 471.
  Up → Up restored the Movie tab and scrollTop 0; portrait and name were
  visible. Up reached the biography toggle at scrollTop 0. TV tab also
  restored 0. The redundant label was absent.
- Mobile portrait top measured 24px (32 logical px). A deliberately enlarged
  biography retained scrollTop 3724 with its toggle fully visible.
- Desktop Matthew McConaughey: grid scrollTop 551 returned to 0 on Movie
  tab focus. Biography toggle restored 0 and the desktop return stayed visible.
- `scripts/validate.sh` passed 164 JavaScript tests and Go/Python/format checks.
  The added behavior regression covers movie/TV tabs, biography controls,
  scaled geometry, a long expanded biography, and preservation of work scrolling.

GitHub build and 117 verification pending. APKs are not compiled locally.
