# Flick playback migration

Reference: `MohtashamMurshid/flick@5260f9b8ca55c479dc425245a233ada41f951166`.
This is a behavior migration with two output adapters, not a second Torrent
engine. Do not describe an HTTP endpoint, metadata callback or build pass as a
completed feature or a visible frame.

| Capability | Upstream owner | Flick TV implementation | Evidence |
| --- | --- | --- | --- |
| Magnet/HTTPS torrent metadata, selection, verified pieces | `torrent.rs` | Pinned dependency; resolve result reused when starting; explicit video selection | Go contract tests; device check required |
| Video file detection and episode grouping | `library.rs` | Calls upstream `is_video` and `parse_episode`; library contains selected actual Torrent videos | Rust build/device check required |
| Pause, seek, time, duration, speed, volume, mute | `player_ui.rs`, `ui.rs`, `playback.rs` | Shared WebView controls; HTML or JNI command adapter | Browser playback; native device check required |
| Preparing, first frame, cache wait, stall, failure, EOF | `ui.rs`, `playback_actor.rs` | Shared state model; texture update is native first-frame evidence; session tokens reject previous-source callbacks | Model tests and browser transitions; native device check required |
| Queue, next episode, resume | `queue.rs`, `ui.rs` | Series ordering from upstream metadata; natural EOF triggers next; Go persists progress after first frame | Persistence tests and browser flow |
| A–B loop, repeat, chapters, audio tracks | `player_ui.rs`, `playback.rs` | WebView menus and typed native commands; HTML capabilities shown honestly | Browser A–B/repeat; native tracks/chapters need suitable media |
| Online subtitle search/download/save | Product adapter based on the supplied `subtitles.js` | Go searches the public OpenSubtitles REST endpoint and downloads Stremio UTF-8 files by ID; no personal API key; a separate 32 MiB decoded subtitle cache | Provider contract/cache tests; live Chinese search and download verified |
| Title cleanup and exact hash | `subtitles.rs` | Upstream `query_from_title` and `movie_hash`; first/last 64 KiB read through VerifiedStream; bounded two-second hash attempt then title fallback | Rust adapter tests/build; verified device probe required |
| SRT/VTT/MicroDVD, overlapping original/translated cues | libmpv in desktop | Indexed WebView cues, subtitle delay, text size, visibility, translation bridge | Node parser tests; browser Chinese subtitle display |
| ASS/SSA layout and effects | libmpv/libass in desktop | libass-wasm 4.1.0 inside WebView; bundled CJK fallback font; controls raise bottom styles without discarding author formatting | Browser canvas contains rendered styled glyphs |
| Embedded PGS/bitmap subtitles | libmpv in upstream | Track labels and selection in the shared subtitle menu; selected PGS is composited by libmpv, with no OCR or translation | Track metadata and command tests; device media with PGS still required |
| Player area/fullscreen/PiP | GPUI/window integration | Fill right area; fullscreen fills stage; Android PiP keeps WebView overlay | Browser geometry; Android PiP check required |

The following are **not** claimed equivalent: arbitrary folder/SAF imports,
bitmap subtitle extraction/OCR, desktop screenshot and timeline thumbnail
features, desktop window settings, advanced equalizer/video-filter settings.
They need separate migration and media/device evidence. YouTube/X download,
Tailscale, remote libraries and pairing remain intentionally excluded.

## Subtitle contract

The WebView sends camelCase (`fileId`, `fileName`, `videoStem`, `torrentId`).
Go uses the public provider flow described in [public-subtitles.md](public-subtitles.md).
IMDb identity, original title and episode context follow TMDB selections and
persist with playback history. The original keyed Rust client is retained for
upstream sync, while the application uses the public adapter.
Search and download states have stale-request generations. Closing a player
or a menu invalidates its in-flight responses.

An exact hash never reads an unfinished sparse file directly. The adapter
fills only the verified first/last 64 KiB of a temporary sparse probe, calls
upstream `movie_hash`, removes the probe, and cancels a stalled read after two
seconds. This avoids delaying title search behind unavailable Torrent pieces.

libmpv subtitle auto-selection and OSD stay disabled. Text subtitle tracks
feed the WebView cue renderer; selecting PGS or another bitmap track enables
libmpv subtitle visibility so the image is composited with video. Bitmap tracks
are shown as authored and are not translated. No player adapter issues
`sub-add`. ASS uses libass in a WebView worker, while original and translated
text cue entry points remain stable:

- `FlickTVSetSubtitleText(text, extension)`
- `FlickTVSetTranslatedSubtitleText(text, extension)`
- `FlickTVPlayerTime(seconds, session)`
- `FlickTVClearSubtitles()`

## Preview and checks

`./scripts/preview.sh fixture` explicitly labels the preview and uses a
six-second test clip. Its Torrent and subtitle fixtures cover the complete
request flow, empty/error/retry and styled ASS. They do not demonstrate public
swarm speed or a successful OpenSubtitles account request.

`./scripts/preview.sh real` builds and starts the local Rust sidecar, checks its
health endpoint, then starts the same Go/WebView UI with the sidecar connected.
Set `FLICK_TV_TRANSFER_URL` only when connecting to an already-running local
sidecar. Real mode never silently substitutes the fixture video or a fabricated
library. `FLICK_TV_TRANSFER_DIR` selects the sidecar's persistent download and
state directories; playback cache defaults to 512 MiB and can be changed with
`FLICK_TV_PLAYBACK_CACHE_MIB`.

`./scripts/validate.sh` runs Go contracts/persistence, JS syntax and meaningful
subtitle/player-model regressions. GitHub additionally tests the Rust adapter,
cross-compiles Android arm64 and builds the APK. Native first frame, seeking,
track changes, PiP and background cleanup require the exact APK on 117.

## Torrent fullscreen and poster frames

Torrent selection and subsequent Torrent card clicks open fullscreen by
default. Back closes the player and returns to the invoking list in one step.
Other sources may still use the right-side player area.

Upstream desktop `thumbnails.rs` uses a separate silent decoder at 20%, then
50% for a dark frame, with a 400px poster and bounded disk cache. That module
is tied to the desktop software renderer and is not exported by Flick's
headless library. On Android, the output adapter captures the already decoded
TextureView video, crops its letterboxing and passes a JPEG to the Go cache.
The HTML adapter captures its video canvas. Neither captures WebView controls
or subtitles. Dark frames are retried a bounded six times; no incomplete
Torrent is sought to 20% just to generate a poster. Cache limits match the
upstream 256 MiB / 2048 files policy. This first-play capture is an explicit
platform adaptation, not the desktop background thumbnail worker.
