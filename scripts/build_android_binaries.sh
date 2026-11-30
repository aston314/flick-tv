#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

OUT="$ROOT/android/app/src/main/jniLibs"
ABIS=${FLICK_TV_ABIS:-arm64-v8a,armeabi-v7a,x86_64}
case ",$ABIS," in
  *,arm64-v8a,*) mkdir -p "$OUT/arm64-v8a" ;;
esac
case ",$ABIS," in
  *,armeabi-v7a,*) mkdir -p "$OUT/armeabi-v7a" ;;
esac
case ",$ABIS," in
  *,x86_64,*) mkdir -p "$OUT/x86_64" ;;
esac

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  echo "ANDROID_NDK_HOME is required for Android Go binaries." >&2
  exit 1
fi

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) host_tag=linux-x86_64 ;;
  Darwin-arm64) host_tag=darwin-arm64 ;;
  Darwin-x86_64) host_tag=darwin-x86_64 ;;
  *) echo "Unsupported NDK host: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac
clang="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host_tag/bin"
export PATH="$clang:$PATH"

go_ldflags="-s -w"
if [ -n "${FLICK_TMDB_TOKEN:-}" ]; then
  case "$FLICK_TMDB_TOKEN" in
    *[!A-Za-z0-9._-]*) echo "Invalid TMDB credential format" >&2; exit 1 ;;
  esac
  go_ldflags="$go_ldflags -X tv.flick.local/core/internal/server.BundledTMDBToken=$FLICK_TMDB_TOKEN"
fi

build_go() {
  abi=$1
  goarch=$2
  compiler=$3
  output="$OUT/$abi/libflicktv.so"
  GOOS=android GOARCH="$goarch" CGO_ENABLED=1 CC="$clang/$compiler" \
    go build -buildmode=pie -trimpath -ldflags="$go_ldflags" -o "$output" ./core/cmd/flicktv
  chmod 0755 "$output"
}

case ",$ABIS," in
  *,arm64-v8a,*) build_go arm64-v8a arm64 aarch64-linux-android35-clang ;;
esac
case ",$ABIS," in
  *,x86_64,*) build_go x86_64 amd64 x86_64-linux-android35-clang ;;
esac
case ",$ABIS," in
  *,armeabi-v7a,*)
    GOOS=android GOARCH=arm GOARM=7 CGO_ENABLED=1 CC="$clang/armv7a-linux-androideabi35-clang" \
      go build -buildmode=pie -trimpath -ldflags="$go_ldflags" \
      -o "$OUT/armeabi-v7a/libflicktv.so" ./core/cmd/flicktv
    chmod 0755 "$OUT/armeabi-v7a/libflicktv.so"
    ;;
esac

python3 "$ROOT/scripts/prepare_torrserver.py"
# Fetch modules before cross-compilation; retry transient proxy stream failures.
(cd "$ROOT/torrent/engine"
  attempt=0
  until go mod download; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 3 ]; then exit 1; fi
    sleep 2
  done
)

build_torrserver() {
  abi=$1
  goarch=$2
  compiler=$3
  (cd "$ROOT/torrent/engine" && GOOS=android GOARCH="$goarch" CGO_ENABLED=1 CC="$clang/$compiler" \
    go build -mod=readonly -tags=nosqlite -buildmode=pie -trimpath -ldflags="-s -w -checklinkname=0 -X server/version.Version=MatriX.152" \
      -o "$OUT/$abi/libflicktv-torrserver.so" .)
  chmod 0755 "$OUT/$abi/libflicktv-torrserver.so"
  # Never accidentally package a previous local Rust build with the new engine.
  rm -f "$OUT/$abi/libflicktv-transferd.so"
}
case ",$ABIS," in
  *,arm64-v8a,*) build_torrserver arm64-v8a arm64 aarch64-linux-android23-clang ;;
esac
case ",$ABIS," in
  *,x86_64,*) build_torrserver x86_64 amd64 x86_64-linux-android23-clang ;;
esac
case ",$ABIS," in
  *,armeabi-v7a,*) GOARM=7 build_torrserver armeabi-v7a arm armv7a-linux-androideabi23-clang ;;
esac
