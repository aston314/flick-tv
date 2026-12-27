#!/bin/bash
# Source-built LGPL-only FFmpeg/mpv; run only on GitHub native macOS runners.
set -euo pipefail
: "${RUNNER_TEMP:?GitHub Actions runner required}"
: "${IINA_ARCHIVE:?Pinned IINA dependency archive required}"
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$RUNNER_TEMP/lgpl-mpv-source"
prefix="$work/prefix"
mkdir -p "$work" "$prefix"/{lib,include/ass,lib/pkgconfig}
export MACOSX_DEPLOYMENT_TARGET=11.0
export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"
export PKG_CONFIG_PATH="$PKG_CONFIG_LIBDIR"
export CFLAGS="-mmacosx-version-min=11.0"
export CXXFLAGS="$CFLAGS"
export LDFLAGS="-mmacosx-version-min=11.0 -Wl,-rpath,$prefix/lib"
jobs="$(sysctl -n hw.logicalcpu)"
fetch() {
  curl -fL --retry 3 "$1" -o "$work/$2"
  printf '%s  %s\n' "$3" "$2" | (cd "$work" && shasum -a 256 -c -)
  tar -xf "$work/$2" -C "$work"
}
# Only permissively licensed subtitle/font libraries from the upstream bundle.
# The upstream GPL mpv / FFmpeg / rubberband libraries are never copied.
unzip -q "$IINA_ARCHIVE" -d "$work/iina"
for lib in libass.9.dylib libfreetype.6.dylib libfribidi.0.dylib libharfbuzz.0.dylib libunibreak.7.dylib libfontconfig.1.dylib; do
  cp "$work/iina/$lib" "$prefix/lib/"
done
ln -s libass.9.dylib "$prefix/lib/libass.dylib"
fetch 'https://github.com/libass/libass/releases/download/0.17.5/libass-0.17.5.tar.xz' libass.tar.xz 2dca25c0e0c837ddf00b52011b3f82cac1e4ddd3ad018227806b0c2288864acc
cp "$work/libass-0.17.5/libass/"{ass.h,ass_types.h} "$prefix/include/ass/"
cat > "$prefix/lib/pkgconfig/libass.pc" <<EOF
prefix=$prefix
libdir=\${prefix}/lib
includedir=\${prefix}/include
Name: libass
Description: Subtitle renderer
Version: 0.17.5
Libs: -L\${libdir} -lass
Cflags: -I\${includedir}
EOF
fetch 'https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz' ffmpeg.tar.xz cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635
(
  cd "$work/ffmpeg-9.0.1"
  ./configure --prefix="$prefix" --disable-gpl --disable-nonfree --disable-version3 --enable-shared --disable-static --disable-autodetect --disable-programs --disable-doc --enable-videotoolbox --enable-audiotoolbox --extra-cflags="$CFLAGS" --extra-ldflags="$LDFLAGS"
  grep -Eq '^#define CONFIG_GPL[[:space:]]+0$' config.h
  make -j"$jobs"
  make install
)
git clone --filter=blob:none --no-checkout https://github.com/haasn/libplacebo.git "$work/libplacebo"
git -C "$work/libplacebo" checkout cee9b076f2c63104ccfd497fa79c39a867293ec4
git -C "$work/libplacebo" submodule update --init --recursive
meson setup "$work/placebo-build" "$work/libplacebo" --prefix="$prefix" --libdir=lib -Ddefault_library=shared -Dauto_features=disabled -Dvulkan=disabled -Dopengl=enabled -Dd3d11=disabled -Ddemos=false -Dtests=false -Dlcms=disabled
meson compile -C "$work/placebo-build" -j "$jobs"
meson install -C "$work/placebo-build"
fetch 'https://github.com/mpv-player/mpv/archive/refs/tags/v0.41.0.tar.gz' mpv.tar.gz ee21092a5ee427353392360929dc64645c54479aefdb5babc5cfbb5fad626209
meson setup "$work/mpv-build" "$work/mpv-0.41.0" --prefix="$prefix" --libdir=lib -Dgpl=false -Dlibmpv=true -Dcplayer=false -Dauto_features=disabled -Dgl=enabled -Dgl-cocoa=enabled -Dcocoa=enabled -Dcoreaudio=enabled -Dvideotoolbox-gl=enabled -Dswift-build=enabled "-Dswift-flags=-target $(uname -m)-apple-macosx11.0" -Dmanpage-build=disabled -Dtests=false
meson compile -C "$work/mpv-build" -j "$jobs"
meson install -C "$work/mpv-build"
python3 "$root/scripts/bundle_desktop_mpv.py" --platform macos --library "$prefix/lib/libmpv.2.dylib" --prefix "$prefix" --output "$RUNNER_TEMP/lgpl-mpv"
python3 - "$RUNNER_TEMP/lgpl-mpv" <<'PY'
import ctypes, pathlib, sys
folder=pathlib.Path(sys.argv[1])
for stem in ('avcodec','avfilter','avformat','avutil','swresample','swscale'):
    lib=next(folder.glob('lib'+stem+'.*.dylib'))
    fn=getattr(ctypes.CDLL(str(lib)),stem+'_license')
    fn.restype=ctypes.c_char_p
    license=fn().decode()
    print(stem, license)
    if not license.startswith('LGPL'):
        raise SystemExit('Non-LGPL FFmpeg library in bundle')
for file in folder.glob('*.dylib'):
    if any(word in file.name for word in ('rubberband','x264','x265','bluray','luajit')):
        raise SystemExit('Unexpected optional library: '+file.name)
PY
