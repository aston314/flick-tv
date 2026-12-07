#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
: "${GOOS:?GOOS is required}"
: "${GOARCH:?GOARCH is required}"
: "${OUTPUT_DIR:?OUTPUT_DIR is required}"
PYTHON_BIN=${PYTHON:-python3}
"$PYTHON_BIN" "$ROOT/scripts/prepare_torrserver.py" >/dev/null
mkdir -p "$OUTPUT_DIR/core"
OUTPUT_DIR=$(CDPATH= cd -- "$OUTPUT_DIR" && pwd)
case "$GOOS" in windows) suffix=.exe ;; *) suffix= ;; esac
LD_FLAGS='-s -w'
if [ -n "${FLICK_TMDB_TOKEN:-}" ]; then
  case "$FLICK_TMDB_TOKEN" in *[!A-Za-z0-9._-]*) echo "Invalid TMDB credential format" >&2; exit 1 ;; esac
  LD_FLAGS="$LD_FLAGS -X tv.flick.local/core/internal/server.BundledTMDBToken=$FLICK_TMDB_TOKEN"
fi
GOOS="$GOOS" GOARCH="$GOARCH" CGO_ENABLED=0 go build -trimpath -ldflags="$LD_FLAGS" -o "$OUTPUT_DIR/core/flicktv$suffix" "$ROOT/core/cmd/flicktv"
(cd "$ROOT/torrent/engine"
  GOOS="$GOOS" GOARCH="$GOARCH" CGO_ENABLED=0 go build -mod=readonly -tags=nosqlite -trimpath \
    -ldflags='-s -w -checklinkname=0 -X server/version.Version=MatriX.152' \
    -o "$OUTPUT_DIR/core/flicktorrserver$suffix" .
)
chmod +x "$OUTPUT_DIR/core/flicktv$suffix" "$OUTPUT_DIR/core/flicktorrserver$suffix"
