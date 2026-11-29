# Flick upstream synchronization

The Rust transfer layer is consumed from the upstream Flick repository as a
Cargo Git dependency. The pinned revision is kept in
`rust/transferd/Cargo.toml`.

Only these responsibilities belong in this repository:

- Android-safe process startup and shutdown;
- a loopback HTTP contract for resolve, transfer status and verified media;
- Android storage paths and diagnostics;
- the Java/WebView integration.

Do not fork `librqbit` or copy Torrent scheduling code into the Android
adapter. When updating upstream:

1. review the Flick changelog and `src/torrent.rs` API;
2. update the `rev` in `rust/transferd/Cargo.toml`;
3. run `cargo check --locked` and the local transfer fixtures;
4. record the upstream commit and any compatibility patch here;
5. verify first verified bytes, seek, cancellation and sidecar shutdown on an
   Android arm64 device.

The desktop GPUI/libmpv UI is not part of the dependency boundary.

Android standalone HTTPS has one transitive compatibility patch, documented in
`rust/compat/README.md`: rustls-platform-verifier 0.7.1 requires a JVM on
Android, while transferd is an executable. Its existing WebPKI backend is
selected with explicit public CA roots for this process. The pinned Flick
revision, tracker handling, Torrent scheduling and subtitle module are intact.
The packaged executable's `--tls-probe` verifies both successful TLS and
rejection of an expired certificate before accepting a device build.
