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

## Exact CI APK and 117

[GitHub CI 46415406132](https://github.com/aston314/flick-tv/actions/runs/46415406132)
passed Go/UI, upstream Rust and Android arm64 packaging at
`93ded3812dca7ed9b5fbfc6db8b9a6121c0817ed`. The exact artifact was installed
as `tv.flick.local.debug.preview117` on SHIELD / Android 11 / WebView 120.
Installed base.apk matched the CI artifact's SHA256:
`f01a673ccc1ea296c98fa1809aebe3afe60dcc9311526f317bbf33f54a8d1b96`.
Current playback closed through normal Back and its transfer list was empty
before the preview data backup/signature replacement/restore. The original
non-preview package was preserved; TalkBack remained off.

The actual bridge returned `android`. Fresh movie view started on 今日热门
with 20 records. A controlled lazy-load check kept the first poster DOM and
appended page 2, yielding 39 distinct cards after deduplication. The all-platform
TV row started with and selected 本周热门, initially with 20 records. The first
uncontrolled catalog check overlapped user navigation; only the explicit
category checks are used as category/pagination evidence.
The controlled TV lazy-load check appended page 2 from 20 to 40 cards, retained
the first poster DOM and stayed on 本周热门. Movie page 2 had one duplicate TMDB
ID, explaining its 39 unique cards rather than 40.

An internal six-second H.264 fixture reached a native first frame. Header and
subtitle-menu close controls were absent; menu entry focused
`embedded-subtitle-off`. The size range focused with the preview fully inside
the scroller. Actual remote Right events adjusted the persisted size from 28
to 32; numeric value, computed preview font and overlay font all became 32px.
The control highlighted, the range's generic shadow was absent, and a device
screenshot showed the preview and live subtitle together with no header/menu
close buttons. One actual Back closed the menu and returned focus to
`player-subtitles`, and settings GET returned size 32. A second actual Back
closed playback. This test pattern verifies layout/rendering/navigation,
not external media synchronization.

After verification the user's original preferences were restored, only the
acceptance history/poster was removed, and the app restarted to the catalog.
All 18 existing user history entries remained. Torrent media storage was
8 KiB after cleanup.

Temporary APK, backup and screenshots are under
`/tmp/flick-trending-117-46415406132/`, including `subtitle-size.png` and a
smaller viewing copy. The acceptance scripts are under
`/tmp/flick-trending-review/`.
