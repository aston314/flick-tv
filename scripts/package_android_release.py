#!/usr/bin/env python3
"""Validate and name the exact signed universal Android APK from release CI."""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import zipfile

parser = argparse.ArgumentParser()
parser.add_argument("apk", type=pathlib.Path)
parser.add_argument("output", type=pathlib.Path)
parser.add_argument("--tag", required=True)
parser.add_argument("--badging", type=pathlib.Path, required=True)
parser.add_argument("--signature", type=pathlib.Path, required=True)
parser.add_argument("--certificate", type=pathlib.Path, required=True)
args = parser.parse_args()
root = pathlib.Path(__file__).resolve().parents[1]
product = json.loads((root / "app.json").read_text())
version = product["versionName"]
assert args.tag == "v" + version, "Stable tag/manifest version mismatch"
badging = args.badging.read_text()
assert re.search(r"package: name='" + re.escape(product["applicationId"]) + r"' versionCode='" + str(product["versionCode"]) + r"' versionName='" + re.escape(version) + r"'", badging), "APK package/version mismatch"
assert "sdkVersion:'" + str(product["minSdk"]) + "'" in badging, "APK minimum SDK mismatch"
assert "application-debuggable" not in badging, "Release APK is debuggable"
abis = product["abis"]
reported_abis = {
    abi.strip()
    for line in badging.splitlines()
    if line.startswith("native-code:")
    for group in re.findall(r"'([^']+)'", line)
    for abi in re.split(r"[,\s]+", group)
    if abi.strip()
}
assert set(abis) <= reported_abis, f"APK does not contain all configured ABIs: expected={abis!r}, reported={sorted(reported_abis)!r}"
with zipfile.ZipFile(args.apk) as archive:
    entries = set(archive.namelist())
    for abi in abis:
        for library in ("libflicktv.so", "libflicktv-torrserver.so", "libmpv.so", "libplayer.so"):
            assert f"lib/{abi}/{library}" in entries, f"APK is missing {abi}/{library}"
certificate = hashlib.sha256(args.certificate.read_bytes()).hexdigest()
assert "Signer #1 certificate SHA-256 digest: " + certificate in args.signature.read_text(), "APK signature differs from configured release key"
args.output.mkdir(parents=True, exist_ok=False)
name = f"flick-tv-{version}-android-universal.apk"
apk = args.output / name
shutil.copyfile(args.apk, apk)
digest = hashlib.sha256(apk.read_bytes()).hexdigest()
notes = (root / f"docs/releases/{version}-release.md").read_text()
manifest = {
    "schema": 1, "channel": "stable", "package_name": product["applicationId"],
    "version_code": product["versionCode"], "version_name": version,
    "min_sdk": product["minSdk"], "abis": abis,
    "size": apk.stat().st_size, "sha256": digest,
    "certificate_sha256": certificate,
    "source_commit": __import__("os").environ["GITHUB_SHA"],
    "download_url": f"https://github.com/{product['privateRepository']}/releases/download/{args.tag}/{name}",
    "release_notes": notes,
}
(args.output / "update.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
print(json.dumps({key: manifest[key] for key in ("package_name", "version_code", "version_name", "abis", "size", "sha256", "certificate_sha256")}, indent=2))
