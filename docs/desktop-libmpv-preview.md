# Desktop torrent libmpv experiment

This is a private development branch, not a stable release. The Wails
desktop host opens only app-owned loopback torrent file URLs in libmpv.
Online sources retain the existing HTML5/HLS path, and Android retains
its existing native player bridge. The web page retains the shared controls,
the original window/fullscreen lease, subtitle translation and history.
Text subtitles are rendered only by the WebView. Bitmap subtitles remain
in libmpv and are not sent to text translation.

On macOS, an OpenGL render context draws behind the transparent WKWebView.
On Windows, libmpv renders into a child HWND below the transparent WebView2.
The one native session owns the libmpv handle and surface; stale events are
rejected by session ID, and native close precedes releasing a torrent.
The CI branch previews use dedicated state and do not self-update or create releases. The repository is public, so downloadable CI previews contain only the app shell and synthetic fixture, not bundled GPL test libraries. Assemble verified library bundles locally for private native validation. Offline fixture mode uses deterministic synthetic translations, not external translation APIs.

The private workflow records package-manager versions and SHA-256 digests. Windows uses a pinned baseline x64 shinchiro/mpv-winbuild-cmake dev library (build 20261210, not x86-64-v3) to avoid the oversized MSYS2 dependency tree,
builds both Mac architectures and Windows x64, exercises real libmpv
software-rendered frames, decode/seek/track selection with a silent synthetic MKV, and runs a
browser bridge/translation integration test. CI headless decode is not proof
of native surface compositing. Before merging/releasing, verify an installed
artifact on each native target, with both text tracks, bilingual overlay,
track change while translation is pending, backward seek, resume/next and
Esc restoring the prior desktop window. Verify MKV/HEVC, PGS, audio tracks,
GPU resource disposal, and compare online MP4/HLS control.
The macOS preview uses the SHA-256-verified IINA deps-buildscripts iina-1.5.0-release bundles (build scripts f86d54276547df6d14104583ea604af67433f1e1); this avoids unsupported Intel Homebrew bottles. The historical preview libmpv binaries declare macOS 11.0 minimum. The private preview can start offline with FLICK_TV_FIXTURE=1 to open only the bundled synthetic MKV via its known fixture item, with no TorrServer networking. This mode is unavailable in a stable release. The macOS preview packages are architecture-specific; the stable Mac
package now targets Apple Silicon ARM64 only and stages its dependency closure. Public distribution
requires a verified LGPL-only libmpv+FFmpeg build (or an explicitly owner-approved application licensing change), corresponding license notices/source materials, and pinned native dependency versions; do not publish this experimental workflow's
unverified dependency bundle as a stable release.
