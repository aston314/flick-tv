# TorrServer playback preparation — 2026-11-30

## Android handoff clarification — 2026-12-01

Reviewed official **TorrServe Android**, revision
`6b2f8d40230ec06b738d7fa070726a43e069ae2a`, separately from TorrServer's Web UI.
[`Play.kt`](https://github.com/YouROK/TorrServe/blob/6b2f8d40230ec06b738d7fa070726a43e069ae2a/app/src/main/java/ru/yourok/torrserve/ui/activities/play/Play.kt#L111-L129)
calls preload, then polls while the torrent state is `T_STATE_PRELOAD`; after
that state ends, it launches the selected player. It does not gate on the
displayed percentage, speed, or a decoder-ready prediction. Its progress UI
polls `preloaded_bytes / preload_size` separately in `InfoFragment.kt`.

Our controller already used `phase == ready` as its handoff condition. The
adapter nonetheless overwrote the completed sample with 100% and fabricated
the remaining byte count; WebView then painted that sample before opening
playback. Those display overrides are removed. Ready now hands off immediately
without repainting a final percentage. The actual normal head/tail preload
work and target remain unchanged: this correction makes state and display
independent, and **does not claim faster buffering or automatic early playback**.
Failures/cancellations still stay out of playback; we retain explicit error
handling rather than copying Android's unrestricted exit-from-preload loop.

Validation includes a backend case where completion preserves an 8/32 MiB
sample (25%) as ready, plus the converse where 100% leaves a still-running
task preparing. WebView cases open on ready at 0%, 35%, 99%, 100%, or without a
percentage and never repaint a terminal sample. Cancellation, stale source
callbacks and direct play keep their existing contract. Engine tests pass
with race detection, including actual seeded preload, Range and eviction.
Root validation also passed Go tests, JS syntax checks and all 72 Node tests.

The installed 117 APK is not updated by this source change. The user's pause
on device installation and remote control remains active.

## Timeout correction

The first preparation APK below added a 120-second total deadline and changed
upstream preload from responsive direct file readers to tracked readers waiting
for complete verified pieces. Those were functional divergences, not a faithful
prebuffer integration. Device logs for the user's Clayface source showed about
25 peers, continued reception near 450 KiB/s and about 26 MiB in cache before
`context deadline exceeded` at 22:49:20, exactly 120 seconds after preparation
started. The deadline ended useful ongoing work and dropped its cache.

Commit `70199016cdc530fa915780709b1056f0be10d6d1` removes that deadline and
restores upstream preload's `file.NewReader()` plus unconditional
`SetResponsive()`. Its head/tail range split and initial readahead are retained.
The app patch still adds cancellation through `ReadContext`, UI progress and
explicit error propagation. Player HTTP streaming separately retains
`ResponsiveMode=false`; the code does not claim all runtime defaults equal the
standalone TorrServer application.

The seeded regression now limits upload to 128 KiB/s with 8 MiB torrent pieces:
preload advanced 16 KiB before any complete piece existed. This fails with the
previous whole-piece preload behavior. It also checks that preparation has no
added context deadline. Existing eviction/refetch, cancel, direct-play cache
handoff, upstream cache tests, root Go race tests and all 54 Node tests passed.

A public Sintel test with the corrected engine advanced through the full
32 MiB target and was observed ready at about 120.2 seconds. This is one network
sample, not a startup-speed guarantee. A media Range request returned HTTP 206,
the correct Content-Range and 65,536 bytes.

[GitHub CI 46445021337](https://github.com/aston314/flick-tv/actions/runs/46445021337)
passed source/tests and Android arm64 packaging. The correction APK is saved at
`/tmp/flick-prebuffer-parity-apk-46445021337/app-debug.apk`, SHA256
`188ca74d7650bc112ec54d4e6431450a64d563d38f5305a7743e997355fc4ffd`.
It has **not been installed on 117**, because the user asked to try the current
app and pause automatic remote operation. Device verification of this correction
remains outstanding; the device still has the first preparation APK described
below.

## First preparation APK

The playback engine is pinned TorrServer MatriX.152, commit
`cfefc6c99699471d96d781fe3a3e30f300fc56a5`, with separately recorded synchronization
and cancellable-preload patches. The prior code, installed preview APK and user
data were backed up before switching. Git backup branch:
`backup/before-torrserver-20261130` (`225cc7d1db5b61369004d71168a098c19bb13c26`).
The local recoverable bundle and APK/data backup are outside the repository in
`../flick-tv-backups/20261130-before-torrserver/`.

The engine uses RAM media storage, a 64 MiB cache target and one active playback
torrent. Persistent library metadata preserves original metainfo file indices;
loading the library after restart does not start torrent transfers. Stop cancels
waiting reads before dropping the session. The target does not cap total process
RSS: protocol allocations, protected reader windows and asynchronous eviction
are additional. See `torrent/README.md` for the source boundary and license.

Playback preparation now covers all normal torrent opens, including library
replay, selected files, retry and next episode. It delegates head/tail buffering
to TorrServer Preload with a 50% cache target (normally 32 MiB). Progress counts
bytes actually read for that preparation, rather than speculative cache fill.
The WebView presents a separate preparation card and creates no player until
the preparation finishes or the user chooses **立即播放**. Direct play cancels
only preparation reads and keeps the same torrent/cache for the player.

Cancel/Back releases preparation; request IDs protect a new source against old
poll responses and delayed cancellation. Timeout/failure stays in the dialog
with retry and cancel. Exactly one playable file skips the file picker. Multiple
files retain checkbox selection, independent title/size columns, multiline
titles, stable row focus and sequential playback.

## Verification

- Root Go tests with race detection and all **54** Node tests passed.
- Upstream `torrstor`/tracker utility tests and adapter tests passed with race
  detection. The real local BitTorrent fixture is 192 MiB with a 64 MiB cache:
  112 MiB sequential reads, eviction and verified refetch pass. Cache stabilized
  near 63–64 MiB in that test. Cancellation of an outstanding read, restart
  without an active torrent, a real 32 MiB upstream prebuffer, stale cancellation
  protection and direct play with the same cache all pass.
- Real public Sintel magnet in browser: single-video import never rendered the
  picker; preparation showed live bytes/peers/rate while the player stayed hidden.
  Full preparation automatically opened HTML video at 1024×436 without a media
  error. Another run selected direct play at **11% / 3.6 MiB**, entered playback
  about **7.2 seconds** later and rendered 1024×436. Network timings are samples,
  not fixed startup guarantees.
- At 960×540 mobile browser emulation, the preparation card fits inside the
  viewport. A three-video fixture with long Chinese/English titles had no overlap
  between checkbox/title/size. The long English row used two lines; Down selected
  the next row with a stable enclosing focus ring.

[GitHub CI 46441235133](https://github.com/aston314/flick-tv/actions/runs/46441235133)
passed Go/WebView, actual seeded playback/cache/preparation tests and Android
arm64 packaging for `9e5b565d9c762fe42770d43baaceb9cb30c0f5b4`. The exact APK
was installed on 117 (SHIELD Android TV / Android 11 / WebView 120), preserving
21 history entries and settings around the per-run debug signature change.
APK SHA256:
`afb983c45240a7cf71a90391c33fec3117394427457161f9e3c5cd6994cc3a67`.

On 117, the active process is `libflicktv-torrserver.so`. HTTPS tracker retrieval
and DHT bootstrap succeeded. The real Sintel import skipped file selection,
showed the new preparation controls, focused **立即播放** and kept the native
player hidden during preparation. Device evidence lives under
`/tmp/flick-torrserver-device/`. Further automated playback/focus checks paused
when concurrent manual operation changed the device's selected resources.

An earlier engine-only APK from
[CI 46431687735](https://github.com/aston314/flick-tv/actions/runs/46431687735)
rendered real Sintel through libmpv on 117, with a recorded first-frame event
about 17.3 seconds after play and a physical screenshot showing video. Those
measurements establish the engine/native rendering path; they do not substitute
for the new preparation UI's direct-play device acceptance.
