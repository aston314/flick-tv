# Page layout and scrolling verification — 2026-11-30

The existing navy/purple/cyan palette and sidebar order are retained.

## Page changes

- Shared content area: reduce horizontal shell padding from 52 to 24 logical
  pixels. Reserve another six inside the scroll region for focus rings. Remove
  the previous one-sided scrollbar allowance and tighten the page heading.
- Hide scrollbar tracks throughout the UI without disabling overflow scrolling.
  Focus reveal handles nested scroll regions and rechecks after viewport changes.
  Wheel scrolling keeps an existing visible focus or moves an offscreen focus
  to a nearby fully visible item without returning the list to its old position.
- Movie/TV lists: keep five columns and complete 2:3 posters, remove the outer
  card panel around title/year, and retain focus only on the rounded poster.
- Details/episodes: reduce duplicated padding, contain the poster, enlarge
  descriptive/episode text and remove the implementation ID from presentation.
- Source dialog: use more of the available width, tighten the header, enlarge
  resource titles and preserve the playback return behavior.
- Library/continue: use 16:9 thumbnails, align text/progress below the image,
  focus only the thumbnail and provide browse/magnet actions for empty states.
- Torrent page: align and enlarge input/actions, clarify the playback entry,
  and truncate long session titles without narrowing progress information.
- Settings: replace native selects with a remote-operable two-column choice
  dialog, style native checkboxes as switches, preserve drafts on failed save
  and ignore stale save rendering after leaving the page.

## Browser evidence

`scripts/validate.sh` passed (Go checks, JS syntax and 29 Node tests). All
six top-level pages were checked at 960×540 mobile, 1280×720, 1920×1080,
1024×768 mobile, 1440×900 and 2560×1080. Each stage filled its client viewport,
pages had no horizontal overflow, and choice dialogs stayed inside the viewport.

Behavior checks in the shared Go fixture preview:

- Long language choices scroll through D-pad navigation, cancel restores the
  invoking choice, and switching from 1024×768 to 960×540 preserves the same
  focused node and makes it visible.
- Saving changed language/seek values sent the selected values. Injected save
  failure retained the draft, restored the save action and showed an inline
  retry message. Retry succeeded. Preview preferences were restored to Chinese
  and a ten-second seek step after testing.
- A seven-episode list scrolled to the last episode with its focus fully visible.
- A temporary 26-resource fixture exercised nested filter scrolling, selection,
  HTML sample playback and returning to the same resource/scroll position.
- An empty-library fixture exposed working browse and magnet shortcuts. The
  magnet action focused its input on the torrent page.
- A real wheel gesture in the in-app browser scrolled the language region with
  no visible scrollbar. When the first item moved outside the visible region,
  focus moved to the next fully visible choice without reversing the scroll.

## Android evidence and limit

On 117 (SHIELD Android TV, Android 11/WebView 120, CSS viewport 960×540), the
modified HTML/CSS/JS were temporarily fulfilled through DevTools in the existing
preview APK. Six pages had no horizontal overflow and hidden scrollbars. ADB
D-pad events scrolled the language dialog, kept its selected item visible and
Back restored the invoking choice. Empty-library actions were also present.

The temporary interception was disabled and the installed page reloaded after
checking. No device preferences, history or torrent tasks were changed. This
is live WebView UI evidence; a new GitHub-built APK was not installed for this
iteration. The installed APK therefore retains its earlier packaged UI.

Temporary screenshots: `/tmp/flick-ui-pass-117-language.png` and
`/tmp/flick-ui-pass-117-movies.png`.
