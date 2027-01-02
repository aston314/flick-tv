# Flick

Flick is a standalone Android TV application for local media libraries and
Torrent playback. It is intentionally separate from the sports-live product.

The app now opens on a Chinese TMDB movie catalog with a separate TV catalog,
search, popular/top-rated/current lists, poster details, season/episode selection
and incremental page loading. Details pass a typed TMDB identity to the magnet
search extension. Native movie lookup uses YTS + Torrentio; native TV lookup
uses EZTV after resolving the IMDb ID. See
[TMDB catalog](docs/tmdb-catalog.md) and [magnet lookup](docs/magnet-sources.md) for configuration,
pagination, validation and current limits.

The current playback migration targets:

- local video library and episode grouping;
- playback progress and automatic next episode;
- magnet and `.torrent` input;
- play verified Torrent pieces while the transfer is still running;
- libmpv Android playback with hardware decoding where the device supports it;
- online subtitle search/download without a personal API key and WebView subtitle cues;
  WebView renders the subtitle overlay so translation and dual-language
  layouts can be added later; A–B looping, speed control and Android PiP.

Online playback offers Vidrock Nova and Hexa in a picker with independent
website loading and retry, using Media3 alongside the libmpv Torrent path.
All websites omit 360p from HLS when higher variants exist and retain a
360p-only source.
See the [Vidsrc.win provider research log](docs/vidsrc-provider-research.md)
for acquired-link methods, candidate sites, quality/speed measurements and
pending verification; [online video sources](docs/video-sources.md) records
adapter behavior and implementation boundaries.

Subtitle handling keeps text and bitmap tracks on the renderer suited to each
format. The WebView parses and renders SRT/VTT/ASS text cues and remains the
extension point for translated text, bilingual layout, styling and positioning.
PGS and other image tracks remain selectable and are composited by libmpv into
the video surface; they are displayed as supplied and are not translated.

The Android player uses the pinned arm64 native libraries from mpv-android
`2026-09-17` during the release build. `scripts/fetch_mpv_android.sh` verifies
the upstream APK SHA256 before extracting `libmpv`, `libplayer`, FFmpeg and
`libc++_shared`. See `docs/mpv-android.md` for the integration boundary and
license obligations.

It does not contain live sports sources, YouTube/X downloading, `yt-dlp`,
Tailscale, remote libraries or remote synchronization. Phone-assisted search
and magnet input use a temporary LAN input page; media/library APIs remain
loopback-only, and the input listener closes on cancellation or expiry.

“本地模式” still permits the public BitTorrent DHT and tracker path required
to discover peers for a magnet. It does not expose a remote media-library
service or a Tailscale control path.

The current bring-up build targets the SHIELD Android TV at `192.168.2.117:5555`
(Android 11, `arm64-v8a`) so device playback can be validated quickly. The
`armeabi-v7a` and `x86_64` packages will be added after the 117 playback path
is stable.

## Torrent engine

Playback uses embedded TorrServer MatriX.152 with a bounded RAM cache and
verified streaming reads. See [torrent/README.md](torrent/README.md) for the
pinned revision, isolated synchronization patch, GPL-3.0 notices and upgrade
procedure. The former Flick/librqbit Rust source remains for rollback/reference;
it is no longer packaged or started.

## Local preview

```sh
./scripts/preview.sh fixture
./scripts/preview.sh real
```

The preview uses the same Go HTTP service and embedded WebView assets as the
Android shell. It serves deterministic fixture data, plays the six-second
HTML video fixture, advances the WebView subtitle clock, and exposes the
online-subtitle and Torrent UI states before native adapters are packaged.

Real mode builds and supervises the local TorrServer engine automatically.
Set `FLICK_TMDB_TOKEN` for the live TMDB catalog, or `FLICK_TV_TRANSFER_URL` to
reuse a sidecar that is already running.

Android CI is intentionally release-oriented now. Ordinary WebView/core
changes are checked locally with `./scripts/validate.sh` and previewed in the
browser; GitHub Android cross-compilation runs for a `v*` tag or an explicit
workflow dispatch. This keeps the 117 device loop from waiting on a full
Android build for every UI iteration.

## Layout

```text
android/       Java Android TV shell and native-player boundary
core/          Go HTTP API and local library state
torrent/       pinned TorrServer source and app adapter
rust/          previous Flick/librqbit implementation (rollback only)
ui/            WebView TV interface
scripts/       preview and validation helpers
tests/         browser and service checks
docs/          architecture and upstream-sync notes
```

Official release packages are built from one stable Git tag by GitHub Actions:
a single Android APK for ARM devices (`arm64-v8a`, `armeabi-v7a`), a macOS
Apple Silicon (ARM64) app, and a Windows x64 app. Desktop packages
include the Go service, TorrServer sidecar, and a dynamically loaded native libmpv for Torrent playback. Online playback continues to use the system WebView. They store state under the current
user's Flick configuration directory. See [release notes](docs/releases/0.1.39-release.md)
for platform playback limits and signing status. macOS Intel is no longer supported
starting with 0.1.8; existing Apple Silicon users of the old universal build
should download the new ARM64 ZIP manually once.
