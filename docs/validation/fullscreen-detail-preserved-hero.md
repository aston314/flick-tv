# Full-screen detail with the original 117 hero

Verified in the browser on 2026-12-03 (Asia/Shanghai).

The detail page hides the sidebar and list heading until Back restores the
catalog. Its backdrop fills the top and both screen edges without a rounded
container or border. A bottom gradient blends into the deep page background.
The installed 117 appearance is retained in the foreground and veil: 0.2 backdrop
opacity plus the existing horizontal dark mask, 180×270 rounded poster,
top-aligned copy, original typography and inline score metadata.

Below the hero, TV seasons/episodes precede the horizontal cast row. Cast cards
show a circular portrait, name and character. Go normalizes TMDB portrait paths
to bounded-size image URLs; missing or failed portraits retain a neutral avatar.
Long overviews can expand without replacing the page. Shows without seasons keep
the torrent search action rather than an inactive episode-jump button.

## Browser evidence

- Real TMDB: movie details and cast for Interstellar; TV details, episode stills
  and cast for VisionQuest. Compared VisionQuest directly with the old Flick
  screen on 117. Poster and text share the same top coordinate. The hero has no
  outer radius or border; the backdrop touches the viewport edges and retains
  its original opacity. Only the poster keeps its rounded corners.
- TV route: primary action → season → episodes → cast. Left stays bounded in
  the first episode column; cast Up restores the last episode. Every inspected
  target remained visible after scrolling; hidden sidebar items were not reached.
- Movie route: original/translated title and overview → actions → cast. Actor
  Left/Right reveals later entries; end boundaries remain bounded. Expanded
  overview can collapse again and retains its focus.
- Back restores the poster focus and sidebar; no detail response may reopen a
  page that was already left. The existing resource-dialog return tests pass.
- Fixture checks: an absent actor image and a simulated image-load error retain
  the avatar; an actual detail 404 presents a reachable Retry action and Back.
- Viewports: 960×540 with mobile/touch emulation, 1280×720, 1920×1080, 1024×768
  and 1600×700. Stage bounds fill the viewport, poster/copy remain top-aligned,
  and the page has no horizontal overflow. Actor rows scroll independently.

## Checks and scope

`scripts/validate.sh` passed (133 frontend tests and Go/Python checks).
`go test -race ./...`, `go vet ./...`, and the reusable TV project contract
passed for the implementation. Regression cases cover the detail focus graph,
missing sections, catalog return state and sanitized portrait URLs.

This is browser/Go validation. No APK was compiled locally, no release tag was
created, and the new detail design has not been installed on 117. The device
was read only to compare the existing hero. Native remote and WebView rendering
still need verification in the next GitHub-built APK.
