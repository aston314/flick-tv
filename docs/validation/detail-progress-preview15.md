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

Pending the exact GitHub-built preview.15 APK; browser checks alone do not
establish native Back or Android rendering acceptance.
