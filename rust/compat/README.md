# Android standalone TLS compatibility

`rustls-platform-verifier/` is the **0.7.1** crates.io source archive, SHA256
`1167586491e2b18b8bfbb293e8180ec17c201c4f076d7cb3070ca964e7598f98`.
Its MIT/Apache licenses are retained.

The upstream Android backend requires initialization from a hosting JVM.
Flick TV runs Rust as a separate executable, so HTTPS trackers and subtitle
requests otherwise panic with `Expect rustls-platform-verifier to be initialized`.

The only behavioral patch is an explicit `standalone-android` feature that
selects the crate's existing `verification/others.rs` WebPKI backend on Android,
using `webpki-root-certs`, exactly as that backend already does for WebAssembly.
Certificate chains, expiry, DNS names and TLS handshake signatures still go
through Rustls/WebPKI verification. No certificate/hostname checks are disabled.
Desktop targets keep their original system-root behavior. Flick's pinned
Torrent, peer scheduling and subtitle source modules remain unchanged.

On updates, compare this directory against the recorded crate version and
reapply only the module-selection/root-source patch. `cargo test` covers the
host adapter; cross-build and run `--tls-probe` against a valid HTTPS host and
an expired-certificate host from the packaged Android executable on 117.
