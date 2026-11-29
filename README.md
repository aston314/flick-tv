# Flick TV

Flick TV is a standalone Android TV application for local media libraries and
Torrent playback. It is intentionally separate from the sports-live product.

The current playback migration targets:

- local video library and episode grouping;
- playback progress and automatic next episode;
- magnet and `.torrent` input;
- play verified Torrent pieces while the transfer is still running;
- libmpv Android playback with hardware decoding where the device supports it;
- online OpenSubtitles search/download and WebView subtitle cues;
  WebView renders the subtitle overlay so translation and dual-language
  layouts can be added later; A–B looping, speed control and Android PiP.

Subtitle rendering is deliberately independent from libmpv. libmpv supplies
the video surface, audio and playback time; the WebView parses and renders
subtitle cues. Do not add mpv subtitle commands or pass subtitle tracks to
mpv. The WebView bridge is the extension point for original subtitles,
translated subtitles, bilingual layout, styling and positioning.

The Android player uses the pinned arm64 native libraries from mpv-android
`2026-09-17` during the release build. `scripts/fetch_mpv_android.sh` verifies
the upstream APK SHA256 before extracting `libmpv`, `libplayer`, FFmpeg and
`libc++_shared`. See `docs/mpv-android.md` for the integration boundary and
license obligations.

It does not contain live sports sources, YouTube/X downloading, `yt-dlp`,
Tailscale, remote libraries, pairing or remote synchronization.

“本地模式” still permits the public BitTorrent DHT and tracker path required
to discover peers for a magnet. It does not expose a remote media-library
service or a Tailscale control path.

The current bring-up build targets the SHIELD Android TV at `192.168.2.117:5555`
(Android 11, `arm64-v8a`) so device playback can be validated quickly. The
`armeabi-v7a` and `x86_64` packages will be added after the 117 playback path
is stable.

## Rust upstream policy

The Torrent engine is intentionally reused from Flick upstream rather than
reimplemented here. `rust/transferd/Cargo.toml` pins the upstream Flick crate
with `default-features = false`. The adapter owns only the Android-facing
process and HTTP contract. Upgrade the pinned `rev` after reviewing upstream
changes, then run the transfer and playback checks.

Playback migration coverage and evidence are tracked in [docs/player-parity.md](docs/player-parity.md).

The upstream core is MIT licensed. Keep upstream attribution and third-party
notices when distributing this application.

## Local preview

```sh
./scripts/preview.sh fixture
```

The preview uses the same Go HTTP service and embedded WebView assets as the
Android shell. It serves deterministic fixture data, plays the six-second
HTML video fixture, advances the WebView subtitle clock, and exposes the
online-subtitle and Torrent UI states before native adapters are packaged.

Android CI is intentionally release-oriented now. Ordinary WebView/core
changes are checked locally with `./scripts/validate.sh` and previewed in the
browser; GitHub Android cross-compilation runs for a `v*` tag or an explicit
workflow dispatch. This keeps the 117 device loop from waiting on a full
Android build for every UI iteration.

## Layout

```text
android/       Java Android TV shell and native-player boundary
core/          Go HTTP API and local library state
rust/transferd Rust sidecar around Flick's Torrent core
ui/            WebView TV interface
scripts/       preview and validation helpers
tests/         browser and service checks
docs/          architecture and upstream-sync notes
```
