#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
MODE=${1:-fixture}
STATE_DIR=${FLICK_TV_STATE_DIR:-${TMPDIR:-/tmp}/flick-tv-preview-state}
case "$MODE" in
  fixture) exec go run ./core/cmd/flicktv -fixture -state-dir "$STATE_DIR" -port "${FLICK_TV_PORT:-0}" -instance-id preview ;;
  real)
    if [ -n "${FLICK_TV_TRANSFER_URL:-}" ]; then
      if ! curl -fsS --max-time 3 "${FLICK_TV_TRANSFER_URL%/}/health" >/dev/null; then
        echo "Rust transfer sidecar is not healthy at FLICK_TV_TRANSFER_URL" >&2
        exit 1
      fi
      exec go run ./core/cmd/flicktv -state-dir "$STATE_DIR" -port "${FLICK_TV_PORT:-0}" -transfer-url "$FLICK_TV_TRANSFER_URL" -instance-id preview
    fi

    TRANSFER_DIR=${FLICK_TV_TRANSFER_DIR:-${TMPDIR:-/tmp}/flick-tv-preview-transfer}
    mkdir -p "$TRANSFER_DIR/downloads" "$TRANSFER_DIR/state"
    cargo build --locked --manifest-path rust/transferd/Cargo.toml
    RUN_DIR=$(mktemp -d "${TMPDIR:-/tmp}/flick-tv-preview.XXXXXX")
    TRANSFER_LOG=$RUN_DIR/transferd.log
    CORE_BIN=$RUN_DIR/flicktv
    TRANSFER_PID=
    CORE_PID=
    TRANSFER_URL=
    cleanup() {
      trap '' HUP INT TERM
      if [ -n "$CORE_PID" ]; then
        kill "$CORE_PID" 2>/dev/null || true
        wait "$CORE_PID" 2>/dev/null || true
      fi
      if [ -n "$TRANSFER_PID" ]; then
        if [ -n "$TRANSFER_URL" ]; then
          curl -fsS --max-time 3 -X POST "$TRANSFER_URL/v1/torrents/release-all" >/dev/null 2>&1 || true
        fi
        kill "$TRANSFER_PID" 2>/dev/null || true
        wait "$TRANSFER_PID" 2>/dev/null || true
      fi
      rm -rf "$RUN_DIR"
    }
    trap cleanup EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM

    go build -o "$CORE_BIN" ./core/cmd/flicktv
    ./rust/transferd/target/debug/flick-tv-transferd \
      --instance-id preview \
      --port "${FLICK_TV_TRANSFER_PORT:-0}" \
      --download-dir "$TRANSFER_DIR/downloads" \
      --state-dir "$TRANSFER_DIR/state" \
      --playback-cache-mib "${FLICK_TV_PLAYBACK_CACHE_MIB:-512}" \
      >"$TRANSFER_LOG" 2>&1 &
    TRANSFER_PID=$!

    ATTEMPT=0
    while [ "$ATTEMPT" -lt 150 ]; do
      TRANSFER_URL=$(awk '$1 == "FLICK_TV_TRANSFERD_READY" { print "http://127.0.0.1:" $2; exit }' "$TRANSFER_LOG")
      if [ -n "$TRANSFER_URL" ]; then
        break
      fi
      if ! kill -0 "$TRANSFER_PID" 2>/dev/null; then
        cat "$TRANSFER_LOG" >&2
        echo "Rust transfer sidecar exited before becoming ready" >&2
        exit 1
      fi
      sleep 0.2
      ATTEMPT=$((ATTEMPT + 1))
    done
    if [ -z "$TRANSFER_URL" ]; then
      cat "$TRANSFER_LOG" >&2
      echo "Timed out waiting for the Rust transfer sidecar" >&2
      exit 1
    fi
    if ! curl -fsS --max-time 3 "$TRANSFER_URL/health" >/dev/null; then
      cat "$TRANSFER_LOG" >&2
      echo "Rust transfer sidecar did not pass its health check" >&2
      exit 1
    fi
    echo "Rust transfer sidecar ready at $TRANSFER_URL"
    echo "Rust transfer log: $TRANSFER_LOG"
    "$CORE_BIN" -state-dir "$STATE_DIR" -port "${FLICK_TV_PORT:-0}" -transfer-url "$TRANSFER_URL" -instance-id preview &
    CORE_PID=$!
    wait "$CORE_PID"
    ;;
  *) echo 'usage: preview.sh fixture|real' >&2; exit 2 ;;
esac
