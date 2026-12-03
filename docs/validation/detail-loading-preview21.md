# Shared detail loading ring · preview.21

Date: 2026-12-03. Movie and actor detail loading now share one markup helper
and CSS composition. They reuse the existing cyan/violet `.loading-spinner`,
enlarged from 42px to 72px with a 5px stroke, and display an 18px status line
24px below. The loading group is centered within the visible content viewport.
The previous bordered message card and inline spinner are removed for these
two initial detail states. Retry/error states keep their existing controls.

Android retains a focusable reading region without a default outline; desktop
retains the return button. Completion/error removes the loading page height
class before rendering content. Native Back and stale request ownership use
the existing catalog paths; no requests, delays or fake progress are added.

Browser checks: 1280×720, 960×540 mobile/touch, 1920×1080. Both pages showed
72 logical px rings and viewport-height loading regions, without overflow.
Android outline computed none/0px. Held callbacks exercised the visible
loading state; simulated failures focused the existing Retry control and
removed the loading height class. Back from actor error restored Matrix.
`scripts/validate.sh` passed 163 frontend tests plus Go/Python/format checks.

## GitHub and 117

GitHub run `47075415561` passed all three jobs from main commit
`ae28e26f2e043b1a1beccbd6cfc139a7267de46f`. The release checksum files passed
verification before `adb install -r`. Installed preview package versionCode 23
on SHIELD Android TV / Android 11 / WebView 120, preserving existing data.

Held title/person callbacks in DevTools to observe the initial loading state.
Both measured 72×72 logical px, 5px borders, cyan/violet colors and a loading
region matching the 540px visible viewport. Content scrollHeight and
clientHeight both measured 720 logical px, with no extra scrolling. Android
outline computed none/0px; navigation toolbars remained hidden. Captured both
screenshots and verified the actor-loading composition visually.

Physical Back left the held actor-loading page; a subsequently delivered stale
callback was rejected. Restored the original request function and opened an
actor using real TMDB data: Robert Downey Jr. loaded successfully, removed the
loading-height class and focused the Movie tab. Physical Back was exercised
again. All temporary request interception was removed; automation stopped.

Evidence: sibling `flick-tv-validation/20261203-preview21/` contains exact APK,
checksums, install log, loading screenshots, geometry and completion JSON.
This change does not alter native playback, torrent caching or subtitles.
