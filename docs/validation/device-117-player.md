# 117 playback verification — 2026-11-29

Device: SHIELD Android TV, Android 11, arm64-v8a, WebView 120.0.6099.230.
The device's own WebView viewport was 960×540 while ADB screenshots were
3840×2160. Native video bounds use normalized viewport coordinates.

## Baseline migration APK

Source: `f1ada960dbf5fdc85e0fba806a179858ef6a046c`.
GitHub run: https://github.com/aston314/flick-tv/actions/runs/46243353570.
APK SHA256: `8152e68a530af2678ef44373fa71ebe128975f9290f9d2f4e919d6f2924d4ed9`.

Observed through the exact installed APK:

- `/health` and `/api/library` were real mode, with the Rust sidecar active.
- Sintel selected file index 5; the page had **no HTML video element**.
- Preparing showed a spinner, then native texture updates released the cover.
- A screenshot after seek showed the actual Sintel scene, with WebView text
  subtitles over the video. Initial opening frames were black content, so a
  ticking clock or that first screenshot alone was not accepted as proof.
- Pause, resume, 1.5× speed and seeking to approximately 11:53 worked.
- Native audio track metadata supplied `eng` to the WebView menu.
- Fullscreen and exit-fullscreen updated both the WebView and native bounds.
- ASS was rendered by the local WebView libass worker. A later canvas check
  counted 2103 nontransparent pixels while native video was playing.
- Missing OpenSubtitles credentials produced an actionable error; no live
  provider download is claimed without a personal API key.
- PiP entered Android's `mode=pinned`. Returning through the launcher exposed
  duplicate Activities; the subsequent source change selects one task owner.

## Cold public-swarm measurement

Source was the legal Sintel magnet `08ada5a7a6183aae1e09d831df6748d566095a10`.
Both Torrent metadata/session and media directories were moved aside before
launch. The initial `/api/transfers` was empty, and progress samples began at
zero verified bytes. Resume was disabled for this test.

| Measured event | Time from clicking the input test action |
| --- | ---: |
| Metadata and video choice ready | 913 ms |
| First native texture frame | 15,166 ms |
| Entire selected 129,241,752-byte video verified | 18,512 ms |

The first frame occurred 14,253 ms after confirming the video selection. At
that moment the engine reported 113,119,896 verified bytes, 37 peers and about
6.62 MB/s. This demonstrates playback while the transfer was incomplete in
this one run. It is not a universal startup guarantee or a measurement for
other magnets. The test used the device's existing network configuration;
proxy/no-proxy equivalence was not independently established.

## User-supplied H.265 magnet

The user supplied infohash `A7D01581391378011A6DF8C063FEA2B5EEEA24E2`.
The first exact-link attempt exposed a separate Android HTTPS problem:
`rustls-platform-verifier 0.7.1` panicked because the standalone executable
has no JVM runtime initialized. The request ended with EOF. This is distinct
from codec or media rendering failure. The compatibility fix and its TLS
certificate tests are tracked in `rust/compat/README.md`; results after the
fixed APK is installed must be appended below.

## Bounded playback-cache verification — 2026-11-30

Source: `f0cecfa6c30ebc7d2a348d8f33defbb83b80db41` on
`codex/upstream-player-parity`.
GitHub run: https://github.com/aston314/flick-tv/actions/runs/46285457475.
The Go/WebView, Rust transfer-core and Android ARM64 APK jobs all passed. The
APK installed on the SHIELD was the CI artifact (SHA256
`c2bf9bb909a43d2ba63053dd67690d4b6d9c7498d77874d416457dddcec3e692`).

On Android 11 / WebView 120:

- Resolved the legal Sintel magnet, selected `Sintel.mp4` (129,241,752 bytes),
  and played it through the native libmpv surface while the Torrent was still
  downloading. A sampled transfer had 33 peers and 31,462,040 verified bytes.
- Sought to 12:05; playback continued and the verified byte count advanced to
  95,818,392. The piece-cache directory measured 93,912 KiB at that sample,
  below the configured 512 MiB per-torrent ceiling. The media itself is smaller
  than that ceiling, so the device run does not exercise a full 512 MiB of
  churn; the local engine end-to-end test exercises eviction and refetch with a
  512 KiB cap on a 4 MiB file.
- Closing the player removed the torrent from `/api/transfers` and left only
  empty cache directories. A second run was force-stopped while playing; after
  relaunch, sidecar startup removed the retained cache and `/api/transfers` was
  empty, so the old playback did not resume.
- Sintel frames were visible on the native surface. The transfer used piece
  files below `.flick-playback-cache`; no complete media file appeared in the
  download directory.

The local bounded-cache test reads a complete file larger than its cap, checks
physical bytes written stay within budget, seeks back to an evicted piece and
compares the refetched bytes with the seed, then releases the session. It passed
alongside all Flick/librqbit/transferd Rust suites and the Go/JavaScript checks.

## Native video cover and subtitle workflow — 2026-11-30

Source `7ec27b35fa605f67299a28e43d46ef4b45e16053`, GitHub run
https://github.com/aston314/flick-tv/actions/runs/46378672434.
APK SHA256: `bd157965e1ffc1565bc9d458c917ca822807cc5a1fc984b3fad4e181335472d0`.
Installed as `tv.flick.local.debug.preview117`; the original debug package was
kept. Preview preferences/history/posters were backed up and restored across
the debug-signature replacement.

The audio-only regression was an opaque WebView player container:
`.player-layer { background: #000 }` appeared after the generic native-active
transparent rule. Inspecting computed style on 117 showed black. Temporarily
making that container transparent immediately revealed the existing native
video and subtitles, without changing libmpv or reopening the media. The
permanent rule is `.player-layer.native-player-active`. The attempted
SurfaceView replacement was reverted; the verified TextureView path remains.
The MediaCodec NULL-window log alone was insufficient to identify the cover.

The CI-built APK subsequently showed real video with no HTML video element.
A current-session sample advanced from 01:36 to 01:40 with controls hidden.
TMDB metadata persisted IMDb identity for the selected titles in history.
The subtitle selection menu contained a downloaded Chinese result while
`keyConfigured` was false. The online flow uses the public provider adapter.
The browser and provider tests separately verified named language selection,
IMDb plus episode requests, no keyword input for identified titles, decoded
Chinese download, cache reuse and rejected non-subtitle responses.

Hiding controls focuses the non-actionable player panel. On 117 that panel
received the WebView's default yellow outline. Adding
`.player-panel:focus { outline: none; box-shadow: none }` to the running page
removed the outline and preserved visible native playback; the change is
committed as `1a2884e`. That observation was a live style check against the
installed APK, not an installation claim for the later build.
