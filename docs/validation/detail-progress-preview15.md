# Detail navigation and episode progress · preview.15

Date: 2026-12-03. Builds run in GitHub Actions; no local APK compilation.

## Changes

- The explicit Android bridge hides pure return toolbars on title and actor
  pages. Browser/desktop retain them. Android loading regions receive focus
  instead of hidden controls; Up boundaries and frame restoration avoid them.
- Both movie and TV heroes use content height with 28 logical pixels before
  the first lower section. The full-bleed backdrop, 0.2 opacity, original dark
  veil, rounded foreground poster, and purple/cyan theme remain intact.
- Movie/TV labels above titles are removed.
- Episode cards read the same persisted history as the library and display
  watched percentage/minutes or completion. Latest same-series/season/episode
  history wins across sources. Explicit mismatched TMDB IDs never match a
  legacy IMDb fallback. Hidden history and invalid positions are excluded.
- Episode bars reuse the library's `progress-track` / `progress-value` classes:
  4px height, rounded ends and cyan-to-violet gradient. Refresh changes only
  the progress nodes, preserves focus, rejects stale season/detail responses,
  and runs again after playback/history saves and nested detail returns.

## Browser and automated evidence

- 151 JavaScript tests, Go tests, Python checks and formatting passed with
  `scripts/validate.sh`. Go race/vet and the TV project contract also passed.
- Real TMDB: Trinity (294607) and Interstellar (157336) both measured exactly
  28 logical pixels between identity content and the first lower section.
- A read-only copy of seven existing Trinity history records was loaded into
  the isolated local preview. Episode 1 showed completion; episode 2 showed
  39% / 13 minutes; other watched episodes showed independent progress. No
  history was written to the device for this preview check.
- Computed progress background matched the library exactly:
  `linear-gradient(90deg, rgb(113, 217, 233), rgb(155, 140, 255))`.
- Android presentation at 1280×720 and mobile/touch 960×540 hid title/actor
  returns and had no horizontal overflow. Actor Up stayed on visible biography
  controls; Back restored the original title.
- Desktop presentation at 1920×1080 retained title and actor return buttons,
  restored Interstellar through the actor button, and had no overflow.

## Physical device

GitHub run `47055623741` succeeded in all three jobs. Release
`v0.1.3-preview.15` points at `c8477844765e91530e440291ea127a17981048dc`.
APK SHA256: `f860dabb1d1d446478254bd0fd3c85512948e67a817de2a2b97d39a924bad77a`.
Installed with `adb install -r` on SHIELD Android TV / Android 11 / WebView 120;
package `tv.flick.local.debug.preview117`, versionCode 17. Data was preserved.

- Actual movie detail measured 28 logical pixels and had no visible return or
  movie-type label. Actor profile opened Matthew McConaughey; its toolbar was
  hidden and category focus was visible. Native Back was exercised.
- Trinity's native Go progress endpoint returned the existing six watched
  episode records. The actual episode-2 bar measured 42.826px of 111px (39%),
  used the library gradient, and showed 13 minutes. Episode 1 showed completion.
  Physical Up keys moved episode → season → primary action.
- During navigation the user reported a yellow actor-loading outline. The
  actual focused loading region computed `rgb(229, 151, 0) auto 1px`, confirming
  the WebView default outline. The user also reported returning to actions
  could leave the poster scrolled away. These need preview.16; preview.15 is
  not the final acceptance for those two issues.

Screenshots/JSON/checksums are in the sibling local validation directory
`flick-tv-validation/20261203-preview15/`; APKs are release assets, not CI
artifacts. No playback-engine behavior or subtitle logic changed in this patch.
