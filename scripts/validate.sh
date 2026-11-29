#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

gofmt -d product.go core ui >/tmp/flick-tv-gofmt.diff
if [ -s /tmp/flick-tv-gofmt.diff ]; then
  cat /tmp/flick-tv-gofmt.diff
  exit 1
fi

go test ./...
node --check ui/app.js
git diff --check
