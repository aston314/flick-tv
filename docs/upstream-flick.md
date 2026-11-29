# Flick upstream synchronization

The Rust transfer layer is based on upstream Flick commit
`5260f9b8ca55c479dc425245a233ada41f951166`, kept under `rust/patches/flick`
while the playback-cache change is upstreamable. The patched `librqbit 9.0.1`
source is under `rust/patches/librqbit`; both directories retain the upstream
license and are refreshed against the upstream revision before an upgrade.

Only these responsibilities belong in this repository:

- Android-safe process startup and shutdown;
- a loopback HTTP contract for resolve, transfer status and verified media;
- Android storage paths and diagnostics;
- the Java/WebView integration.

Do not put Torrent scheduling or storage policy in Java or WebView. The Android
adapter selects playback mode and owns its cache directories; the Rust patch
owns piece admission, stream windows and verified-state eviction. When updating
upstream:

1. review the Flick changelog and `src/torrent.rs` API;
2. refresh `rust/patches/flick` and `rust/patches/librqbit` from the selected
   upstream revision;
3. run the playback-cache tests plus the local transfer fixtures;
4. record the upstream commit and any compatibility patch here;
5. verify the cache hard limit, first verified bytes, seek after eviction,
   cancellation and sidecar shutdown on an
   Android arm64 device.

The desktop GPUI/libmpv UI is not part of the dependency boundary.

Android standalone HTTPS has one transitive compatibility patch, documented in
`rust/compat/README.md`: rustls-platform-verifier 0.7.1 requires a JVM on
Android, while transferd is an executable. Its existing WebPKI backend is
selected with explicit public CA roots for this process. The pinned Flick
revision, tracker handling, Torrent scheduling and subtitle module are intact.
The packaged executable's `--tls-probe` verifies both successful TLS and
rejection of an expired certificate before accepting a device build.
