#!/usr/bin/env python3
"""Prepare the checksum-pinned torrent dependency with isolated playback fixes."""
import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import time
import zipfile


def verify_archive(archive, module, version, expected):
    prefix = module + "@" + version + "/"
    digest = hashlib.sha256()
    with zipfile.ZipFile(archive) as source:
        for name in sorted(source.namelist()):
            if not name.startswith(prefix) or ".." in PurePosixPath(name).parts:
                raise ValueError("Torrent client archive contains an invalid path")
            if name.endswith("/"):
                continue
            file_hash = hashlib.sha256(source.read(name)).hexdigest()
            digest.update((file_hash + "  " + name + "\n").encode())
    actual = "h1:" + base64.b64encode(digest.digest()).decode()
    if actual != expected:
        raise ValueError("Torrent client source checksum mismatch")


def main():
    root = Path(__file__).resolve().parents[1]
    pin = json.loads((root / "torrent/client-upstream.json").read_text())
    module, version, expected = pin["module"], pin["version"], pin["sum"]
    locked = (root / "torrent/engine/go.sum").read_text().splitlines()
    if f"{module} {version} {expected}" not in locked:
        raise SystemExit("Torrent client pin differs from engine go.sum")
    env = dict(os.environ, GOWORK="off")
    # Outside the product module: fetching a pinned archive must not edit its
    # go.mod/go.sum. Read the archive, never a potentially edited cache folder.
    with tempfile.TemporaryDirectory(prefix="flick-torrent-source-") as work:
        for attempt in range(3):
            result = subprocess.run(
                ["go", "mod", "download", "-json", module + "@" + version],
                cwd=work, env=env, capture_output=True, text=True,
            )
            if result.returncode == 0:
                break
            if attempt < 2:
                time.sleep(2 ** (attempt + 1))
        if result.returncode:
            raise SystemExit("Pinned torrent client download failed: " + (result.stdout + result.stderr).strip())
    download = json.loads(result.stdout)
    if download.get("Sum") != expected:
        raise SystemExit("Torrent client download differs from pinned checksum")
    archive = Path(download["Zip"])
    verify_archive(archive, module, version, expected)
    target = root / "torrent/client-patched"
    with tempfile.TemporaryDirectory(prefix="flick-torrent-patch-", dir=root / "torrent") as work:
        stage = Path(work)
        prefix = module + "@" + version + "/"
        with zipfile.ZipFile(archive) as source:
            for name in source.namelist():
                if name.endswith("/"):
                    continue
                path = stage / name[len(prefix):]
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(source.read(name))
        for patch in sorted((root / "torrent/client-patches").glob("*.patch")):
            subprocess.run(["git", "apply", "--unsafe-paths", str(patch)], cwd=stage, check=True)
        if target.exists():
            shutil.rmtree(target)
        stage.rename(target)
    print("Prepared checksum-pinned torrent client with playback scheduling fixes")


if __name__ == "__main__":
    main()
