# Compact resource filters and source playback progress

Date: 2026-12-04.

## Device observation

The installed preview.31 on 117 (SHIELD Android TV, Android 11,
WebView 120.0.6099.230) was inspected without starting playback or changing
history. Its Dexter: Resurrection S2E5 resource dialog used eight filters in
two rows. Every filter occupied 281 logical pixels because four equal grid
columns filled the entire dialog. The resource cards had no playback markers.
Screenshots and sanitized geometry/history samples are in the sibling folder
`flick-tv-validation/20261204-source-progress/`.

## Change

- Keep the four-column TV focus graph and 48-pixel button height, but size
  columns to their content. Typical filters now occupy 156–174 logical pixels.
  Long selected values are capped at 240 pixels and ellipsized.
- Read exact torrent hashes from persisted app history through
  `POST /api/catalog/source-progress`. No torrent resolution, video reads,
  engine requests or playback sessions are created by this endpoint.
- Display watched percentage, elapsed minutes and the existing cyan/violet
  progress gradient on matching resource cards. Completed records show
  `已看完`. Unplayed and deleted records show no marker.
- Preserve file/season/episode identity for multi-file packs. Current filter
  selections determine the matching episode; browsing an entire season shows
  the most recently watched episode. Other hashes never inherit progress.
- Refresh on opening the dialog, returning from playback and completing
  queued history writes. Update existing card nodes and retain current focus.
  Stale responses are discarded; failures retain usable prior progress.

## Verification

- `scripts/validate.sh`: Go tests, JavaScript syntax, 189 JavaScript behavior
  tests, 3 Python tests and whitespace checks passed.
- `go test -race ./core/internal/server`, `go vet ./...` and the skill's
  `validate_tv_app.py` contract check passed.
- Browser fixture using the same embedded Go/UI assets: 960×540 with Android
  TV user agent/mobile emulation, 1280×720 and 1920×1080. Filters remained
  compact without horizontal overflow. All-long-label simulation remained
  bounded at 240 pixels per button with text ellipsis.
- Directional movement was exercised between both filter rows and resource
  cards. Opening a quality choice and returning preserved progress. Local
  fixture history produced a 50% bar, completed history produced a full bar,
  and removing the record removed the marker. The accessible card label
  includes its progress.

These are source/browser checks. No APK was built locally or installed for
this change; 117 still runs preview.31. Native playback speed and the final
installed appearance require a subsequent GitHub-built APK update.
