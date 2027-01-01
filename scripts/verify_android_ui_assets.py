#!/usr/bin/env python3
"""Verify exactly one canonical UI tree in a packaged Android APK."""
import argparse
import hashlib
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "assets/flick-ui/"


def expected_assets(ui):
    result = {}
    for pattern in ("*.js", "*.css", "locales/*.js", "assets/**/*", "vendor/libass/**/*",
                    "vendor/franc/**/*", "vendor/hls.min.js", "vendor/HLS-LICENSE.txt"):
        for path in ui.glob(pattern):
            if path.is_file():
                result[path.relative_to(ui).as_posix()] = path
    return result


def verify(apk, ui, abis):
    expected = expected_assets(ui)
    font = ui / "vendor/libass/NotoSansCJKsc-Regular.otf"
    assert font.is_file(), "canonical complete subtitle font missing"
    # A distinctive 4096-byte slice detects accidental embedding in a native
    # Go executable even if the APK has separately added the same asset.
    with font.open("rb") as source:
        source.seek(4096)
        marker = source.read(4096)
    assert len(marker) == 4096 and len(set(marker)) > 16
    with zipfile.ZipFile(apk) as archive:
        entries = [entry for entry in archive.infolist()
                   if not entry.is_dir() and entry.filename.startswith(PREFIX)]
        names = [entry.filename[len(PREFIX):] for entry in entries]
        assert len(names) == len(set(names)), "duplicate shared UI entry"
        assert set(names) == set(expected), (
            f"UI assets differ; missing={sorted(set(expected)-set(names))}, "
            f"extra={sorted(set(names)-set(expected))}"
        )
        for name, source in expected.items():
            with archive.open(PREFIX + name) as stream, source.open("rb") as original:
                h1, h2 = hashlib.sha256(), hashlib.sha256()
                for chunk in iter(lambda: stream.read(65536), b""): h1.update(chunk)
                for chunk in iter(lambda: original.read(65536), b""): h2.update(chunk)
                assert h1.digest() == h2.digest(), f"changed shared UI asset: {name}"
        cores = []
        for abi in abis:
            path = f"lib/{abi}/libflicktv.so"
            info = archive.getinfo(path)
            assert marker not in archive.read(info), f"{abi} core still embeds the shared font"
            cores.append((abi, info.compress_size, info.file_size))
        assert not any(n.endswith("/libflicktv-transferd.so") for n in archive.namelist()), "obsolete Rust sidecar packaged"
        print("APK bytes:", apk.stat().st_size)
        print("Shared UI entries:", len(entries), "compressed bytes:", sum(x.compress_size for x in entries))
        for abi, packed, raw in cores:
            print(f"Core {abi}: {packed} compressed bytes, {raw} raw bytes")
        return len(entries)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("apk", type=Path)
    parser.add_argument("--abis", required=True)
    args = parser.parse_args()
    verify(args.apk, ROOT / "ui", args.abis.split(","))
