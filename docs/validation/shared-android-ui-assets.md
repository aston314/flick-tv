# Shared Android UI assets

The previous 117 ARM64 debug APK was 50.3 MB (Go core 23.9 MB compressed, 41.7 MB unpacked); the v0.1.5 dual-ARM release was 89.3 MB. The complete Noto Sans CJK font and libass WebAssembly/legacy renderer were embedded separately into each architecture-specific Go executable.

Android now packages the canonical UI files once in the signed base APK at `assets/flick-ui/`. The Java supervisor passes its installed `ApplicationInfo.sourceDir` to the core. The core validates required assets before announcing readiness, opens a single read-only ZIP handle, and serves the same URLs/MIME types/bytes. It does not extract another copy, download assets, use a new persistent cache, or change the subtitle/player path. Desktop and host preview continue to use embedded resources; the two small HTML entry documents remain embedded in the native core on all platforms.

Gradle copies the canonical UI tree into generated assets only; manifests, ABIs, signing, data directories and the legacy Rust backup remain unchanged. CI checks byte-for-byte asset hashes, rejects duplicates and a font still embedded in either native core, and prints exact compressed APK/asset/core sizes. The optional `full_abi_check` workflow_dispatch input builds a dual-ARM debug APK without publishing, so the size can be verified without local compilation or a release operation.

Go tests exercise ZIP root isolation, exact original asset bytes and failure before readiness when required files are absent. Browser fixtures remain unchanged. Physical device startup/subtitle verification requires a separate test APK installation.
