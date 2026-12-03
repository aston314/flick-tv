# Catalog filters and phone input · preview.27

Date: 2026-12-03. Movie filters no longer render a “类型” label; TV platform
and category rows no longer render “平台 / 分类” labels. Group accessibility
names remain. Filter choices align with the first poster without a label gutter.

Search remains collapsed until the header icon is activated. The expanded
form adds “扫码搜索” after Search, using the same submission, paging and focus
logic as direct text input. The torrent row now has “选择视频 / 扫码添加”;
the sample clip button, its action and obsolete empty-state copy are removed.

## Input service

The current branch had no existing phone-input implementation. A shared Go
service now creates one five-minute session for movie, TV or magnet input.
Its separate ephemeral LAN listener serves only the token-scoped phone form;
the application/library/player APIs remain bound to loopback. Session tokens
use 24 random bytes. No pairing code is displayed or entered.

The phone sends one final value; the TV previews it and offers Search or
Choose video. Cancel, refresh, page change, native Android onStop, browser
background, expiry and process shutdown release the session/listener. Late
callbacks cannot submit into a different catalog or cancel a replacement
session. Creating sessions is serialized so a late request cannot replace a
newer session on the server. Failed connections offer refresh and preserve
ordinary keyboard input.

QR generation uses pinned `github.com/skip2/go-qrcode`
`v0.0.0-20200617195104-da1b6568686e`; its MIT license is bundled in
`ui/assets/go-qrcode-LICENSE.txt`. No runtime CDN or external pairing service
is used.

## Validation

- Go race tests cover each input kind, exact value round trips, QR PNG
  generation, duplicate/concurrent/wrong-field submissions, invalid/oversized
  values, cancellation, refresh, expiry, offline failure and LAN/API isolation.
- JS tests cover polling, confirmation, cancellation during create/poll,
  serialized refresh, expired values, network errors and stale catalog callbacks.
- Browser 1280×720: filter/poster left edges match; search → QR → a LAN POST
  of “星际穿越” → TV preview → confirmation returns real movie results and
  focus on `catalog-movie-157336`; the listener is closed after confirmation.
- Separate 390×844 phone browser form submits “三体” successfully; TV search
  returns 10 results and focus on `catalog-tv-204541`. The phone form has no
  horizontal overflow.
- Torrent phone input reaches the existing resolve flow. This local preview
  has no torrent sidecar, so the expected recoverable engine-unavailable state
  appears; no browser torrent-playback claim is made. Back restores torrent-scan.
- Refresh invalidates the old token (410), and Back restores the originating
  scan action. At 960×540 mobile/touch the modal fits the viewport, both TV
  filter rows align at x193.5px, no visible labels/pairing code remain, and the
  modal returns focus to catalog-search-scan.

At 1920×1080 the dialog also fits, no pairing code/visible filter labels remain,
and the native background-cancel entry point closes it and restores scan focus.
Final source checks pass: Go checks, 170 frontend tests, three Python tests,
focused Go race tests, `go vet ./...` and the TV project contract.

GitHub Actions 47113171940 passed and the exact checked preview.27 APK was
installed as versionCode 29. Android 11 rejected Go's netlink-based interface
enumeration, preventing session creation on 117. This device-only failure and
its verified native-address fix are recorded in
`phone-input-android-preview28.md`. Preview.28 retains these shared flows and
passes the actual TV/LAN input checks. APK builds run only on GitHub.
