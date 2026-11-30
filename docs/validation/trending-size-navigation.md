# Trending lists, subtitle size and Android Back — 2026-11-30

Movie daily trending and all-platform TV weekly trending are the first
categories and the defaults for fresh views. Existing list state survives a
return from detail/playback. They use `/trending/movie/day` and
`/trending/tv/week` through the normal Go catalog adapter, app credential,
`language=zh`, metadata cache, and real upstream page numbers. Platform-specific
TV categories keep their discover queries.

Subtitle size now has its own rounded control highlight, a numeric value and a
fixed-height text preview that uses the selected size. Left/Right and dragging
update value, track fill, preview and the visible overlay together. Focusing
the range reveals both its control and preview inside the scrolling menu.
Size still persists through the existing preferences path on menu close.

The Android bridge explicitly reports `getPlatform() == "android"`. Android
player/header and player-menu navigation close controls are omitted. Menus
focus their first action; a menu with no actions gets a focusable reading
region supporting remote scrolling. Back closes the menu and then the player,
restoring the invoking focus. Browser/desktop hosts keep close buttons, even
if they have a native playback adapter. The timeline's Up route stays bounded
when no header close target exists. Error recovery actions are retained.

## Local and browser evidence

Go checks, Go race checks, go vet, JavaScript syntax and 47 Node tests passed.
Tests cover kind-specific trending periods, credentials/language, pagination,
cache separation, search precedence, provider allowlists, lazy continuation,
Android menu/Back routes, empty reading menus and remote size/preview updates.

Live Go requests to both trending kinds for pages 1 and 2 returned 20 records
per page with distinct leading IDs, `fixture:false` and `hasMore:true`. Movie
and TV categories appeared first with the requested Chinese labels. The
existing application key was reused without exposing it in UI or responses.

At 960×540 mobile emulation, a focused size control had the cyan border and no
generic rectangular input shadow. Three actual Right presses changed 28 to 31
in the value, preview's computed font and subtitle overlay, without moving
focus. The preview stayed inside its menu viewport (y=288.29..372.29 versus
y=107.25..407.25). At size 56 its text still fit. Browser close buttons remained
available. An explicit Android-host simulation omitted header/menu close
buttons, started on `embedded-subtitle-off` and returned to `player-subtitles`
on Back; the following Back closed playback. An explicit desktop host retained
both close controls. This simulation is UI evidence, not native APK evidence.
