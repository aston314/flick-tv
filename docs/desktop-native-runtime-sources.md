# Desktop native playback runtime

Flick loads the library at runtime through the libmpv C API. The library is
separate from the application executable and can be replaced with a compatible
libmpv ABI 2 build; on macOS a modified local bundle can be ad hoc signed again.
No project license is changed by the native playback addition.

## macOS (Apple Silicon ARM64 only)

The release job builds mpv with `-Dgpl=false` and FFmpeg with `--disable-gpl
--disable-nonfree --disable-version3`, and checks the resulting FFmpeg
libraries' reported licenses before packaging. All libraries remain dynamic.

* [mpv 0.41.0 source and license](https://github.com/mpv-player/mpv/tree/v0.41.0)
  — source archive SHA256 `ee21092a5ee427353392360929dc64645c54479aefdb5babc5cfbb5fad626209`.
* [FFmpeg 9.0.1 exact source archive](https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz)
  — SHA256 `cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635`.
* [libplacebo exact source commit](https://github.com/haasn/libplacebo/tree/cee9b076f2c63104ccfd497fa79c39a867293ec4)
  — recursively fetch the submodules recorded by that commit.
* Subtitle and font libraries are taken from [IINA pinned dependency build](https://github.com/iina/deps-buildscripts/releases/tag/iina-1.5.0-release).
  Only libass, FreeType, FriBidi, HarfBuzz, libunibreak and Fontconfig are included;
  prebuilt GPL mpv and FFmpeg are not used. Their exact source URLs, versions,
  SHA256 values, patches and build commands are recorded in
  [versions.env and buildscripts](https://github.com/iina/deps-buildscripts/tree/f86d54276547df6d14104583ea604af67433f1e1).
  In particular: [libass 0.17.5](https://github.com/libass/libass/releases/tag/0.17.5),
  [FreeType 2.14.3](https://download.savannah.gnu.org/releases/freetype/),
  [FriBidi 1.0.16](https://github.com/fribidi/fribidi/releases/tag/v1.0.16),
  [HarfBuzz 14.2.1](https://github.com/harfbuzz/harfbuzz/releases/tag/14.2.1),
  [libunibreak 7.0](https://github.com/adah1972/libunibreak/releases/tag/libunibreak_7_0),
  and [Fontconfig 2.18.1](https://gitlab.freedesktop.org/fontconfig/fontconfig/-/tree/2.18.1).
  Their source archives contain individual copyright and license notices.

To rebuild the native library, use the release tag's
`scripts/build_desktop_mpv_lgpl_macos.sh`, `scripts/bundle_desktop_mpv.py`,
and GitHub Actions workflow `.github/workflows/android.yml`, which specify
the native builds and packaging steps, verified archives, and build flags.
The IINA build script above is the exact source and build instructions for
the reused subtitle and font libraries.

The stable macOS release uses one Apple Silicon runner: it builds and tests
the pinned LGPL native closure against the synthetic video, then stages that
same tested closure into the ad-hoc-signed app and verifies its ZIP. The Ubuntu
fixture job is shared with Windows; there is no separate macOS native-library
artifact handoff or second Mac allocation.

For a non-publishing CI check, use **Actions → Android TV CI → Run workflow**
on a branch with `macos_release_check` enabled and both Android preview
options disabled. This exercises the same native tests, signing and package
verification, without a release draft, a bundled TMDB credential or a GitHub
Release upload. The verified ZIP is retained only as a workflow artifact for
inspection. Stable tags still require the shared checks, release draft and
all three platform release jobs before manifests and checksums are published.

## Windows x64

The DLL is the unmodified official [mpv 0.42.0 LGPL library archive](https://github.com/mpv-player/mpv/releases/download/v0.42.0/libmpv-v0.42.0-x86_64-w64-mingw32-lgpl.zip)
(SHA256 `8e5f77430efc53ef175804ba6618527e3af0448a0dcabf04d3cc72659d1a6fce`).
Its [corresponding source and license](https://github.com/mpv-player/mpv/tree/b0841e8c4d156b8403dc1876c4cbd9011eb583f3)
and [official build workflow](https://github.com/mpv-player/mpv/actions/runs/41936479105)
identify the exact sources, dependency build recipes, and configurations used
for the binary. The upstream license text accompanies the DLL.

The Windows build used the upstream job
[mingw64-full (win64, lgpl)](https://github.com/mpv-player/mpv/actions/runs/41936479105/job/126946096816),
the [FFmpeg-Builds source recipes](https://github.com/BtbN/FFmpeg-Builds),
and the exact build container
`ghcr.io/btbn/ffmpeg-builds/win64-lgpl@sha256:d2290020ecfd15e95366c828f236c7e3d8066fd6a92507d93b6b119bc3aed48a`.
The corresponding FFmpeg revision reported by the official smoke test is
[baa68e6](https://github.com/FFmpeg/FFmpeg/commit/baa68e6).
