# Online picker: one active source

Date: 2026-12-04. Replaces preview.36's parallel website presentation for both
regional and Vidrock/Hexa playback in response to the user's supplied script,
toolbar screenshot and request to apply it to the original sources too. No APK installed during
this change; 117 still has preview.36.

The reference `web_5 (2).js` distinguishes three choices:
`getCurrentWeb5OnlineApiSource` restores one website, `showWeb5OnlineSeriesSelect`
chooses a title/version, and `pickWeb5OnlinePlaylist` picks a playback line.
The product now uses the same separation:

- Initial resolution requests one saved website, defaulting to 非凡. Other
  websites remain idle. A new bounded PUT endpoint persists only a validated
  registry ID in Go's existing state; restart/local-port changes retain it.
- The toolbar contains 选片 and 视频源; 线路 appears only with multiple playable
  lines. Opening a list is local. Multiple matching versions wait for manual
  selection. The chosen line produces one playback card in the main panel.
- Backend parses available line metadata but inspects/registers only the
  selected manifest. It excludes share pages, keeps exact-episode matching and
  never silently falls back when a requested line is unavailable.
- Retry preserves the chosen website, version and line. Website switches clear
  old choices and cancel old requests. Stale callbacks cannot change a new/closed
  picker. Back closes the current choice list first, restoring its button.
- English playback uses the same picker, defaulting to Vidrock Nova; Hexa only
  resolves on selection. Regional and English website preferences are saved
  separately. Hexa exposes alternative line names without inspecting their
  manifests until chosen. Player headers/context, return focus and 360p filtering
  are retained. Player control-bar styling retains its established path.
  Regional requests continue using direct origins.

## Verification

All 252 frontend tests, three Python checks, Go tests, race checks and vet pass.
Obsolete parallel-picker tests were replaced by the shared picker tests.
Focused backend tests verify persisted-source restart, rejection of unregistered
IDs and malformed line IDs, only-selected-manifest inspection, explicit line
switch, separate group preferences, Hexa single-line inspection and no fallback
to another line. Controller tests verify one initial
resolution, saved/default source selection, source persistence before switch,
version/line requests, retry identity, cancellation and stale callbacks.

Twenty-five real DOM/controller assertions pass at 1920×1080, 1280×720 and mobile
960×540. They use actual Go catalog/registry fixtures with controlled media
replies. They check compact controls, the visible shared 72px logical loading
ring, manual version selection, one playback card, menu navigation, fifth-source
visibility, Back focus restoration, zero probes from opening menus, one request
on source switch, request cancellation, English Nova default, manual Hexa
switch, header navigation to torrents and playback-return source/header/focus
preservation without a new resolve.

These checks do not establish real provider playback or Android remote behavior.
Browser scripts/evidence are in sibling
`flick-tv-validation/20261204-single-source-picker/`.

Implementation commit `fe8cf33` passed
[GitHub CI 47345956878](https://github.com/aston314/flick-tv/actions/runs/47345956878):
Go/WebView, pinned TorrServer and Android APK build/content/identity checks.
This was a branch build, without a new preview release or installation to 117.
