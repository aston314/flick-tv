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

## GitHub and 117 acceptance

GitHub run `47079221386` passed all three jobs from main commit
`d27fee176af493619b80d3aefa0c0c0b33ef346c`. Release APK and update manifest
passed SHA256 verification. Exact APK digest:
`013df89771a2f69e7d6841852737407b656ecca1cf587879bf3c429753837096`.

Installed the GitHub APK with `adb install -r` on SHIELD Android TV, Android 11,
WebView 120, preview package versionCode 24. No APK was compiled locally.

- Robert Downey Jr.'s actor label was absent, with portrait and name both at
  visible top 24px (32 logical px).
- Physical Down/Down reached movie-grid scrollTop 473; Up/Up restored Movie
  tab focus and scrollTop 0. Portrait, name and focused tab were all visible.
  Another Up reached `person-bio-toggle` at scrollTop 0.
- Physical Down/Right/Center selected TV; entering a TV work and Back restored
  `person-work-tv-59941`, scrollTop 88. Up restored TV tab and 0; Up restored
  biography toggle and 0, with portrait/name/control visible throughout.
- Automation stopped at the actor header. Screenshots, focused-state JSON,
  checksum files and install log are in sibling
  `flick-tv-validation/20261203-preview22/`.
