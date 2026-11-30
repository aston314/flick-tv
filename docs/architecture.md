# Flick TV architecture

Flick TV is a local-first Android TV player. The repository does not contain
the sports-live product, live-source adapters, remote-library protocol or link
download workers.

```text
Android Java shell
  ├─ starts the Go core on a dynamic loopback port
  ├─ owns lifecycle, Back/exit confirmation and the WebView
  ├─ owns the libmpv Android Surface/JNI adapter
  └─ keeps a WebView subtitle overlay above the video surface

Go core
  ├─ local library/index/progress API
  ├─ fixture and real local-data modes
  ├─ redirects Torrent media to the TorrServer engine and proxies transfer JSON
  ├─ searches public OpenSubtitles and caches Stremio UTF-8 subtitle downloads
  └─ passes the TorrServer engine endpoint to the TV UI

TorrServer engine (Go, separate supervised process)
  ├─ imports pinned TorrServer torrent/cache/reader packages
  ├─ uses 64 MiB RAM cache target and no disk media backend
  ├─ enables public DHT/tracker discovery for magnet playback only
  ├─ serves the existing loopback /v1 contract and verified Range reads
  ├─ retains original torrent file indices for playback-history identity
  └─ stops old readers before dropping a playback session; never auto-resumes

WebView UI
  ├─ TV navigation and focus graph
  ├─ library, continue watching, transfer and settings pages
  ├─ player controls and normalized playback states
  └─ parses SRT/ASS/VTT cues and renders original/translated subtitle overlays
```

The native player boundary is deliberately independent of the torrent engine
boundary. Torrent sources enter through the Go core only long enough to receive
a local `307 Temporary Redirect`; libmpv then talks directly to the TorrServer
engine for HTTP Range reads. Go does not copy the media body, so probing,
seeking and steady-state playback avoid a second byte-transfer hop. The
sidecar still exposes only verified Torrent bytes. mpv renders the video
surface only; WebView renders subtitles so later translation,
dual-language layout and custom styles do not depend on mpv's subtitle
renderer. The native player contract is intentionally one-way for subtitle
timing: it calls `window.FlickTVPlayerTime(seconds)` and never sends a
subtitle command to mpv. The WebView exposes
`window.FlickTVSetSubtitleText(text, extension)`,
`window.FlickTVSetTranslatedSubtitleText(text, extension)` and
`window.FlickTVClearSubtitles()` for the subtitle pipeline. The UI must receive the same
`preparing → presenting → playing → buffering → ended/failed` lifecycle for
both local files and Torrent sources.

The first Android milestone is not a complete release. It is a physical
arm64 TV check that opens one legal test Torrent, waits for a verified piece,
renders a first frame through libmpv and survives pause, seek, Back and
process shutdown.

Torrent playback uses the same visible player states as local playback, with
two additional stream states: `waiting-first-piece` before the first verified
piece reaches libmpv, and `buffering` when `paused-for-cache` is reported or a
stream that was playing stops advancing for about 1.2 seconds. Both states
keep the player surface and control bar in place and show a centered spinner;
the overlay is removed only after a first frame or a resumed playback-time
update. This follows upstream Flick's stream behavior rather than treating a
Torrent URL like an already-local file.
