# Filmography dates and transparent launcher assets · preview.24

Date: 2026-12-03. Actor credits now sort by release date (movies) or first-air
date (TV), descending, before the 24-item pagination. Future dated works remain
included. Missing or invalid dates follow all valid dates. Equal dates use the
TMDB ID ascending to keep page boundaries deterministic. Popularity no longer
affects the order. Movie/TV tabs and the existing focus/return paths are shared.

The canonical mark remains `ui/assets/flick-mark.svg`. Its gradient tile and
dark star are preserved. The adaptive icon background is now transparent, and
the TV banner retains RGBA transparency instead of an opaque RGB backdrop.
Legacy icons and startup assets retain their existing alpha. Launcher focus
highlights, masks and shadows are controlled by the host launcher.

## Verification

- Go actor tests cover movie/TV date selection, future works, empty/invalid
  dates, equal-date ties, and popularity conflicting with chronology. A
  30-item integration fixture verifies ordering across the 24-item boundary.
- `scripts/validate.sh`: Go checks, 164 frontend tests and three Python tests
  pass. Focused Go race tests, `go vet ./...` and TV project contract pass.
- Real TMDB person 6384: movie/TV first and second pages are newest-first with
  no duplicates. Browser movie pagination and opening/returning from a work
  retain the loaded page and original poster focus; TV tab also starts newest.
- Generated launcher PNG, startup PNG and TV banner have RGBA alpha 0 outside
  their content; the adaptive background specifies `#00000000`.

## GitHub package

- Main commit: `3d3a1b1991aacfa28281a1d6e1e3526a1b11dd0f`.
- Tag: `v0.1.3-preview.24`; versionCode 26; existing preview117 package/signing
  identity retained.
- [GitHub Actions 47086870072](https://github.com/aston314/flick-tv/actions/runs/47086870072)
  passed all three jobs, including full race tests, TorrServer contracts,
  Android resource compilation, native builds and APK/signature checks.
- Downloaded release APK: 48,367,169 bytes; SHA256
  `49d7a08be52603833aee0a591219e30135d83a3c8b06de2b52ae87c6ccb91f8b`.
  Both APK and update manifest match the published checksum file. Inspecting
  the packaged PNGs confirms startup and banner RGBA transparency survived
  Android packaging.

## 117 installation and observed UI

The user authorized installation after the initial playback deferral. The
published checksum was checked again, then `adb install -r` succeeded on SHIELD
Android TV / Android 11. Package inspection confirms versionCode 26 and
`0.1.3-debug-117`. Startup reached the existing catalog with saved navigation
state; no uninstall or data clearing was performed.

- Movie search toggle is a direct topbar child, vertically aligned with the
  heading, with a 4.5px physical inset at the device scale.
- Matrix detail hero and sections both use 32px logical side padding, and the
  Android return toolbar is hidden.
- Person 6384 movie works start with dates 2027-08-12, 2027-03-11, 2026-06-21,
  2026-06-17, 2026-04-06, 2025-10-14, 2025-06-04 and 2025-05-09. Actor hero
  and works gutters are 32px, without horizontal overflow.
- A held-source measurement did not produce a loading node, so device ring
  size is not claimed from that attempt; the request override was restored.
- The device then moved to the system launcher, and the WebView no longer
  exposed a page. Automatic navigation stopped to avoid conflicting with the
  user's operation. TV ordering/pagination remain covered by browser/API and
  automated tests above; final launcher transparency rendering and those
  additional device routes were not accepted in this run.

No APK is built locally. Evidence/artifacts are under the sibling
`flick-tv-validation/20261203-preview24/` folder.
