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

GitHub Actions and installation on 117 pending. No APK is built locally.
