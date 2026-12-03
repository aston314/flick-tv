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

GitHub build and 117 confirmation pending. This change does not alter native
playback, torrent caching or subtitle behavior.
