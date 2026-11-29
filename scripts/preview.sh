#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
exec env FLICK_TV_FIXTURE=1 go run ./core/cmd/flicktv -fixture -port "${FLICK_TV_PORT:-0}" -instance-id preview
