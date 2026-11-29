# Flick TV architecture

Flick TV is a local-first Android TV player. The repository does not contain
the sports-live product, live-source adapters, remote-library protocol or link
download workers.

```text
Android Java shell
  ├─ starts the Go core on a dynamic loopback port
  ├─ owns lifecycle, Back/exit confirmation and the WebView
  └─ will own the libmpv Android Surface/JNI adapter

Go core
  ├─ local library/index/progress API
  ├─ fixture and real local-data modes
  └─ supervises the Rust transfer sidecar when Torrent support is enabled

Rust transferd
  ├─ imports Flick upstream's torrent module with no desktop features
  ├─ owns librqbit sessions, verified pieces and transfer state
  └─ exposes an Android-safe loopback contract

WebView UI
  ├─ TV navigation and focus graph
  ├─ library, continue watching, transfer and settings pages
  └─ player controls and normalized playback states
```

The native player boundary is deliberately independent of the Rust transfer
boundary. A Torrent source may eventually be exposed as a loopback HTTP Range
URL or as a libmpv custom stream. The UI must receive the same
`preparing → presenting → playing → buffering → ended/failed` lifecycle for
both local files and Torrent sources.

The first Android milestone is not a complete release. It is a physical
arm64 TV check that opens one legal test Torrent, waits for a verified piece,
renders a first frame through libmpv and survives pause, seek, Back and
process shutdown.
