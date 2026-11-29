#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

VERSION=${MPV_ANDROID_VERSION:-2026-09-17}
APK_URL="https://github.com/mpv-android/mpv-android/releases/download/${VERSION}/app-default-arm64-v8a-release.apk"
APK_SHA256="0b0e0a534dd6b8d2b117f06952e0600064ad97702e48bff02543e3e32107803d"
OUT="$ROOT/android/app/src/main/jniLibs/arm64-v8a"
TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/flick-mpv.XXXXXX")
trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$OUT"
curl --fail --location --silent --show-error "$APK_URL" -o "$TMP_DIR/mpv.apk"
if command -v sha256sum >/dev/null 2>&1; then
  printf '%s  %s\n' "$APK_SHA256" "$TMP_DIR/mpv.apk" | sha256sum -c -
else
  printf '%s  %s\n' "$APK_SHA256" "$TMP_DIR/mpv.apk" | shasum -a 256 -c -
fi

for lib in libc++_shared.so libavcodec.so libavdevice.so libavfilter.so \
  libavformat.so libavutil.so libmpv.so libplayer.so libswresample.so libswscale.so
do
  unzip -p "$TMP_DIR/mpv.apk" "lib/arm64-v8a/$lib" > "$OUT/$lib"
done

echo "Prepared pinned mpv-android $VERSION arm64 libraries in $OUT"
