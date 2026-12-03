# Collapsible catalog search · preview.17

Date: 2026-12-03. Android APK compilation runs only in GitHub Actions.

## Interaction

Movie/TV headings have a labeled search icon. Each catalog starts with its
search form hidden. The icon opens the form, scrolls it into view and focuses
the text input. Search keeps the current browse category/provider in state;
TMDB's search endpoint ignores discovery filters while a query is applied.
Clear returns to that category and keeps the editor available. Toggle/Back
clears and collapses search, returning focus to the heading icon. On Android,
the IME handles its first Back; page Back then collapses the search. Explicit
submit/leave/close calls a feature-detected bridge to finish native editing.

Search results keep the form open. Movie and TV states are independent;
returning from title/actor pages preserves the submitted query, draft, list
and poster focus. Selecting a category/provider clears and collapses search.
Non-catalog pages and full-screen details hide the heading icon.

## Focus paths

- Collapsed: poster Up → category; top filter Up → search icon;
  icon Down → selected first filter; icon Left → sidebar.
- Expanded: icon Down → input; input/clear/submit Up → icon;
  horizontal movement skips the clear control when empty; form Down → filter.
- Submit focuses the submit action during loading and the first result on
  success, or the input for an empty result. Failure exposes Retry. Late
  results do not pull focus from navigation. Collapse cancels/replaces pending
  search requests and prevents stale responses focusing a hidden input.
- Sidebar Right restores a valid remembered content target; hidden input
  targets are rejected by the shared visibility guard.

## Browser / automated verification

- 157 frontend tests and Go/Python/format checks passed. Added behavior tests
  cover collapse, hidden targets, independent movie/TV drafts, category restore,
  stale replies, failures, empty results, and detail return.
- Real TMDB searches: 星际穿越 returned five movie results; 沙丘 returned 17.
  Submit entered the corresponding first poster. Opening Interstellar and Back
  restored the query and original poster; another Back collapsed search and
  restored Trending. Counts describe the observed response only.
- 960×540 mobile/touch, 1280×720 and 1920×1080 had no horizontal overflow.
  Collapsing saves 83 logical pixels. Movie and TV first-filter Up reached the
  icon; opening reached input; empty-input Right skipped Clear; Escape collapsed
  and restored icon focus. Library hid the icon and returning to Movies
  restored the applied query and expanded form.

## GitHub and 117 acceptance

GitHub run `47060978483` passed all three jobs (Go/WebView, TorrServer,
Android). Release `v0.1.3-preview.17` is built from main commit
`637c3e697f5c971d8458aaffae419c50cf6fcda7`. Downloaded release files passed
SHA256 verification. APK digest:
`d0252222b71e527fe4c6291cbe9b1abcc134462324e8e107f03db008ddbfd09c`.

Installed the exact GitHub APK with `adb install -r` on SHIELD Android TV,
Android 11 / WebView 120, package `tv.flick.local.debug.preview117`,
versionCode 19. Local library/history/settings were preserved.

- Physical Up from Movie category reached the heading icon. Center opened
  search with `catalog-query` focused and document focus true.
- Native ADB key input entered `Interstellar`; Enter submitted, hid the IME
  (`mInputShown=false`) and focused the Interstellar result poster. Center
  opened its detail; physical Back restored the same query and poster focus.
  Another Back collapsed search and focused the icon; Down reached Trending.
- TV independently started collapsed. Opening its input showed the actual
  Android keyboard (`mInputShown=true`). Center on the keyboard committed `q`
  into the field. This verifies a real IME commit as well as the DOM focus path;
  it does not claim composed Chinese-input coverage on every IME/WebView.
- With the IME visible, first Back hid it while retaining the expanded form
  and `q`; second Back cleared/collapsed search and focused the TV search icon.
- With search collapsed, physical Down traversed provider → category → first
  poster. Left reached the sidebar, Right restored that poster; no hidden
  editor received focus. The final screenshot shows the compact TV catalog.

Native and browser screenshots, focused-state JSON, checksums and install log
are in sibling local directory `flick-tv-validation/20261203-preview17/`.
Remote automation has stopped. Playback/subtitle code was not part of this
acceptance.
