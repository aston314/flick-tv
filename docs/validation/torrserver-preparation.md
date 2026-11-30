# TorrServer playback preparation — 2026-11-30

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
