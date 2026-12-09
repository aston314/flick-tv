# Continue-watching source labels — 2026-12-09

Continue-watching cards show a magnet or play icon in a neutral badge at the
top-right of their artwork. Below the title and episode/year metadata, one
ellipsized line identifies the resource:

- Torrent: known quality, selected video file size, release type and release
  group, omitting unknown fields.
- Online: last-played provider and line, falling back to the source type for
  older records without those details.

The engine supplies the selected file's original basename and byte length from
its existing metadata. A season-pack total is never used as a single episode's
size. Source labels do not inspect tracks or make additional network requests.
The history snapshot persists only display fields, never media URLs, request
headers or magnet links. Progress-only writes preserve a prior snapshot.

Validation:

- Go race tests and vet passed; history tests cover restart, old-client updates,
  rejected invalid snapshots and library response enrichment.
- The engine test checks selected-file metadata in a multi-file season pack.
- All 350 UI tests and JavaScript syntax checks passed.
- Four Python release/source checks passed.
- Browser fixture checks at 960×540, 1280×720 and 1920×1080 showed equal-height
  cards, one-line ellipsis, no horizontal overflow and badges inside artwork.
- An Android-like mobile viewport at 960×540 retained the same layout. Shared
  D-pad movement and visible focus continued across cards; the badge and summary
  add no focus stops. Management selection marks remain on the opposite corner.
- All Media retains its prior presentation without these source badges.

This is implementation and browser validation. No APK was built locally or
installed on a TV for this change.
