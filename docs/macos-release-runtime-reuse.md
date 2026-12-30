# macOS release runner and native-runtime provenance

The Mac release has one packaging job. A small Ubuntu plan selects
`macos-15-intel` **only** when a reviewed native-runtime lock matches the
current native-source and recipe fingerprints and the original published
release and CI evidence remain available and unchanged. Otherwise it selects
`macos-15` and builds/tests a fresh ARM64 LGPL closure on that runner. Neither
path skips the shared checks, stable draft, Android/Windows release gates,
or final checksum/manifest publication requirements.

The initial lock is the official Flick **v0.1.16** release
(`f1fe415a01b29d5e1cd5b26c62722cc579901339`, native release run
[52544006157](https://github.com/aston314/flick-tv/actions/runs/52544006157)).
It pins the exact release ID, three asset IDs/lengths/SHA256 digests, stable
desktop manifest source commit, successful native/packaging/publication jobs,
and the already verified ad-hoc app CodeDirectory hash. Ad-hoc signing is
bundle integrity, **not** an Apple Developer ID certificate or notarization.
The exact original release bytes and GitHub provenance are required in
addition to signature checks.

The Intel job downloads the pinned software ZIP, verifies it against the
published manifest and checksums, validates the original app signature and
bundle identity, and copies **only** its flat ARM64 libmpv dependency closure.
Each dylib must have its original hash, ARM64 Mach-O architecture, valid
signature and closed dependency graph; all LGPL/source notices are checked.
The old app and sidecars are neither executed nor shipped. Host tests run
on Intel, explicitly distinguishing the previously verified ARM64 decoding
fixture from tests actually executed on the current host. Fresh ARM64
sidecars and the Wails application are built from the current source;
Wails itself is installed and run on the host architecture. The new app
seals individually signed runtime files without rewriting them. The LGPL and
source notices and dependency manifest are kept under
`Contents/Resources/mpv/arm64/`, rather than the code-only Frameworks directory;
all notice bytes are also checked against their pre-move SHA256 values. Its signed
`Contents/Resources/Flick-build.json` records current source and native-runtime
provenance, and the final ZIP retains the normal Apple Silicon filename.

The fingerprint includes the tracked desktop tree, native JS bridge/player,
Go module locks, product configuration, source/packaging build scripts and
LGPL source notices. Only exact version metadata fields are excluded. The
native workflow commands, Go tool version, pinned IINA digest and fixture
recipe have a separate fingerprint. Changes require a fresh ARM-native
build and real decode/subtitle tests. Once that release has actually been
published and verified, a separately reviewed update to
`scripts/macos-runtime-lock.json` may pin its verified bytes and CI proof.
Do not simply change fingerprints to force reuse. If API provenance is
missing or mismatched during planning, select fresh native verification; a
later download/verification failure stops the release rather than accepting
untrusted bytes.

**Non-publishing CI verification:** dispatch Android TV CI on a branch with
`macos_release_check=true`, leaving both Android options off. The workflow
runs the same packaging job, with no TMDB credential and no GitHub Release
writes, and retains its verified ZIP as a private Actions artifact. Add
`macos_force_native=true` to explicitly exercise the full ARM-native fallback.
An Intel branch check must actually finish on a real GitHub runner before
claiming cross-build, signature or packaging success. Static checks are
not a replacement for a native runner test or Apple Silicon device test.
