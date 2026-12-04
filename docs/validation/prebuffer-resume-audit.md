# Resume position and prebuffer audit

Date: 2026-12-04. Source audit only; no buffer behavior changed.

The issue below is addressed by the subsequent implementation documented in
`resume-aware-prebuffer.md`. This file preserves the original audit evidence.

The current frontend preparation request sends file index and request ID, not
saved time or a byte offset. The adapter delegates to cancellable TorrServer
`PreloadContext(fileID, target)`, retaining the upstream file-head/file-tail
preload strategy. It therefore prepares the same opening/index regions even
when the app already has a later resume point.

Only after preparation does `Player.present` compute `Model.resume` and pass the
time to the native adapter (or HTML seek). Playback HTTP Range requests use
`ServeContent` and the cache-backed seekable reader. The reader offset and
readahead/cache window then follow the requested position, so resuming does
not require sequentially downloading everything before it. The extra initial
preload can still waste startup time before data near the resume point arrives.

A future improvement should coordinate required container metadata/index reads
with the actual resume region, sharing the playback cache and avoiding a
competing scanner/reader. Playback time must map through MKV/MP4 indexing or the
player's actual Range requests; `position / duration * file size` is only a rough
estimate and must not be presented as an exact seek for variable-bitrate files.

Relevant implementation: `ui/playback-prepare.js`, `ui/player.js`,
`torrent/engine/prepare.go`, `torrent/upstream/torr/preload.go`,
`torrent/patches/0002-cancellable-preload.patch`,
`torrent/upstream/torr/stream.go` and `torrstor/reader.go`.
