#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

./scripts/validate.sh
echo "Web flow is ready. Start the fixture preview with:"
echo "  ./scripts/preview.sh fixture"
echo "Then open the printed loopback URL and play Sintel or Big Buck Bunny."
