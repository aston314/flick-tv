#!/usr/bin/env python3
"""Verify the imported TorrServer subset is byte-identical to its pinned source."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / "torrent"
manifest = json.loads((root / "upstream-files.json").read_text())
for name, expected in manifest.items():
    actual = hashlib.sha256((root / "upstream" / name).read_bytes()).hexdigest()
    if actual != expected:
        raise SystemExit(f"TorrServer source changed: {name}")
actual_files = {p.relative_to(root / "upstream").as_posix() for p in (root / "upstream").rglob("*") if p.is_file()}
if actual_files != set(manifest):
    missing = sorted(set(manifest) - actual_files)
    extra = sorted(actual_files - set(manifest))
    raise SystemExit(f"TorrServer file list mismatch: missing={missing!r}; extra={extra!r}")
print(f"Verified {len(manifest)} pristine files: TorrServer MatriX.152 / cfefc6c99699")
