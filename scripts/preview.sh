#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
MODE=${1:-fixture}
STATE_DIR=${FLICK_TV_STATE_DIR:-${TMPDIR:-/tmp}/flick-tv-preview-state}
case "$MODE" in
  fixture) exec go run ./core/cmd/flicktv -fixture -state-dir "$STATE_DIR" -port "${FLICK_TV_PORT:-0}" -instance-id preview ;;
  real) exec go run ./core/cmd/flicktv -state-dir "$STATE_DIR" -port "${FLICK_TV_PORT:-0}" -transfer-url "${FLICK_TV_TRANSFER_URL:?Set FLICK_TV_TRANSFER_URL to the local Rust sidecar}" -instance-id preview ;;
  *) echo 'usage: preview.sh fixture|real' >&2; exit 2 ;;
esac
