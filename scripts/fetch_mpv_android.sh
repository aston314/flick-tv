#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
VERSION=2026-09-17
ABIS=${FLICK_TV_ABIS:-arm64-v8a,armeabi-v7a,x86_64}
TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/flick-mpv.XXXXXX")
trap 'rm -rf "$TMP_DIR"' EXIT
for abi in $(printf '%s' "$ABIS" | tr ',' ' '); do
  case "$abi" in
    arm64-v8a) digest=0b0e0a534dd6b8d2b117f06952e0600064ad97702e48bff02543e3e32107803d ;;
    armeabi-v7a) digest=30c63f5528530f56cdece5d6466c749976f01bdcd8c8e67ae76e70a54b7243aa ;;
    x86_64) digest=347cef5d0c2fe76ec95e19685597ad5d208e5309cc0642d51ae656b125ce1d07 ;;
    *) echo "Unsupported ABI: $abi" >&2; exit 1 ;;
  esac
  out="$ROOT/android/app/src/main/jniLibs/$abi"
  mkdir -p "$out"
  curl --fail --location --silent --show-error --retry 3 --connect-timeout 15 --max-time 180 \
    "https://github.com/mpv-android/mpv-android/releases/download/$VERSION/app-default-$abi-release.apk" -o "$TMP_DIR/mpv.apk"
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s  %s\n' "$digest" "$TMP_DIR/mpv.apk" | sha256sum -c -
  else
    printf '%s  %s\n' "$digest" "$TMP_DIR/mpv.apk" | shasum -a 256 -c -
  fi
  for lib in libc++_shared.so libavcodec.so libavdevice.so libavfilter.so libavformat.so libavutil.so libmpv.so libplayer.so libswresample.so libswscale.so; do
    unzip -p "$TMP_DIR/mpv.apk" "lib/$abi/$lib" > "$out/$lib"
    test -s "$out/$lib"
  done
  echo "Prepared pinned mpv-android $VERSION $abi libraries"
done
