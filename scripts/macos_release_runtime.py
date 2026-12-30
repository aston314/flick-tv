#!/usr/bin/env python3
"""Fail-closed provenance selection and reuse of a verified Apple Silicon runtime.

Only the flat libmpv closure from an explicitly pinned, published Flick release
can be reused. No executable from that release is run or reused as the app.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "scripts/macos-runtime-lock.json"
REPO = "aston314/flick-tv"
BUNDLE_ID = "tv.flick.local.desktop"
RUNTIME_PATH = "Flick.app/Contents/Frameworks/mpv/arm64/"
NOTICE_PATH = "Flick.app/Contents/Resources/mpv/arm64/"
NOTICES = (
    "SOURCES.md", "mpv-Copyright.txt", "mpv-LGPL.txt", "libplacebo-LICENSE.txt",
    "FFmpeg-LGPL-2.1.txt", "libass-COPYING.txt", "iina-archive-sha256.txt",
    "preview-dependencies.json",
)
TOOLS = (
    "go.mod", "go.sum", "product.go", "app.json",
    "scripts/build_desktop_mpv_lgpl_macos.sh", "scripts/bundle_desktop_mpv.py",
    "scripts/build_desktop_sidecars.sh", "docs/desktop-native-runtime-sources.md",
)
NATIVE_STEPS = (
    "Generate silent synthetic video with two subtitle tracks",
    "Install build tools on CI only", "Fetch pinned subtitle renderer libraries",
    "Build LGPL-only native library from pinned source",
    "Verify native playback and subtitle tracks against release library",
    "Record native source and license notices",
    "Build ARM64 sidecars", "Build ARM64 Wails application", "Stage and verify the ARM64 app",
)


class VerificationError(Exception):
    pass


def require(valid, message):
    if not valid:
        raise VerificationError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def command(*args, cwd=ROOT):
    result = subprocess.run(args, cwd=cwd, capture_output=True, text=True, check=False)
    if result.returncode:
        raise VerificationError(f"{args[0]} command failed: {' '.join(args[1:3])}")
    return result.stdout.strip()


def git(*args):
    return command("git", *args)


def blob(ref, path):
    return subprocess.check_output(["git", "show", f"{ref}:{path}"], cwd=ROOT)


def normalized(path, data):
    # Version bumps alone do not change the native component. Everything else
    # in the app configuration, plist, and Wails configuration is fingerprinted.
    if path in ("app.json", "desktop/wails.json"):
        value = json.loads(data)
        if path == "app.json":
            for key in ("versionName", "versionCode", "desktopVersionCode"):
                value.pop(key, None)
        else:
            value.get("info", {}).pop("productVersion", None)
        return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    if path == "desktop/resources/darwin/Info.plist":
        value = plistlib.loads(data)
        for key in ("CFBundleVersion", "CFBundleShortVersionString"):
            value.pop(key, None)
        return plistlib.dumps(value, sort_keys=True)
    return data


def fingerprint(ref):
    paths = git("ls-tree", "-r", "--name-only", ref, "--", "desktop", "ui").splitlines()
    paths = {name for name in paths if name.startswith("desktop/")
             or name.startswith("ui/desktop-mpv.") or name.startswith("ui/player")}
    paths.update(TOOLS)
    return sha(json.dumps({name: sha(normalized(name, blob(ref, name))) for name in sorted(paths)},
                          sort_keys=True, separators=(",", ":")).encode())


def recipe_fingerprint(text):
    """Fingerprint the actual checked-in native recipe, excluding job gates.

    This also detects workflow dependency/tool/fixture changes even when the
    standalone build scripts stay the same. Old and new recipe hashes are
    separately pinned because the combined job adds uncached tests.
    """
    steps = {}
    for name in NATIVE_STEPS:
        matches = re.findall(r"(?ms)^      - name: " + re.escape(name)
                             + r"\n(.*?)(?=^      - |^  [\w-]+:\n|\Z)", text)
        require(len(matches) == 1, f"native recipe step missing or ambiguous: {name}")
        block = matches[0]
        run = re.search(r"(?ms)^        run: (?:\|\n((?:          .*\n?)*)|([^\n]+))", block)
        require(run, f"native recipe has no script: {name}")
        steps[name] = (run.group(1) or run.group(2)).strip()
    workflow_macs = re.findall(r"(?ms)^  (desktop-native-macos-release|desktop-macos-release):\n(.*?)(?=^  [\w-]+:\n|\Z)", text)
    require(workflow_macs, "macOS release job missing")
    steps["mac-go-versions"] = sorted(re.findall(r"go-version: ['\"]?([\d.]+)", "\n".join(b for _, b in workflow_macs)))
    # Old matrix values and new fallback pin are part of the provenance too.
    steps["iina-pins"] = sorted(set(re.findall(r"(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])",
                                              "\n".join(b for _, b in workflow_macs))))
    steps["native-runners"] = sorted(set(re.findall(r"\bmacos-\d+(?:-intel)?\b", text)))
    return sha(json.dumps(steps, sort_keys=True, separators=(",", ":")).encode())


def load_lock():
    lock = json.loads(LOCK.read_text())
    require(lock["schema"] == 1 and lock["repository"] == REPO, "wrong runtime lock identity")
    require(re.fullmatch(r"v\d+\.\d+\.\d+", lock["tag"]), "runtime lock must name a stable tag")
    require(re.fullmatch(r"[a-f0-9]{40}", lock["source_commit"]), "runtime source commit invalid")
    for name, item in lock["assets"].items():
        require(PurePosixPath(name).name == name and item["size"] > 0 and re.fullmatch(r"[a-f0-9]{64}", item["sha256"]),
                "runtime asset lock invalid")
    require(set(lock["assets"]) == {lock["archive"], "update-desktop.json", "SHA256SUMS.txt"}, "runtime asset lock incomplete")
    return lock


def compatible(lock, current):
    anchor = lock["source_commit"]
    require(git("rev-parse", lock["tag"] + "^{commit}") == anchor, "runtime source tag moved")
    git("merge-base", "--is-ancestor", anchor, current)
    require(fingerprint(anchor) == lock["source_fingerprint"], "locked native source fingerprint changed")
    require(recipe_fingerprint(blob(anchor, ".github/workflows/android.yml").decode()) == lock["anchor_recipe_sha256"], "locked original native recipe changed")
    require(fingerprint(current) == lock["source_fingerprint"], "native bridge, dependency, build script or provenance changed")
    require(recipe_fingerprint(blob(current, ".github/workflows/android.yml").decode()) == lock["recipe_sha256"], "native recipe/tool/fixture changed")


def gh_api(path):
    return json.loads(command("gh", "api", f"repos/{REPO}/{path}"))


def verify_release(lock, api=gh_api):
    release = api(f"releases/tags/{lock['tag']}")
    require(release["id"] == lock["release_id"] and release["tag_name"] == lock["tag"]
            and release["draft"] is False and release["prerelease"] is False and release.get("published_at"),
            "runtime anchor is not the pinned published stable release")
    assets = release["assets"]
    for name, expected in lock["assets"].items():
        found = [item for item in assets if item["name"] == name]
        require(len(found) == 1, f"missing or ambiguous release asset {name}")
        item = found[0]
        require(item["id"] == expected["id"] and item["size"] == expected["size"]
                and item["state"] == "uploaded" and item.get("digest") == "sha256:" + expected["sha256"],
                f"published release asset changed: {name}")
    run = api(f"actions/runs/{lock['run_id']}")
    require(run["id"] == lock["run_id"] and run["head_sha"] == lock["source_commit"] and run["event"] == "push"
            and run["head_branch"] == lock["tag"] and run["conclusion"] == "success"
            and run["path"] == ".github/workflows/android.yml", "native release CI provenance changed")
    for record in lock["jobs"]:
        job = api(f"actions/jobs/{record['id']}")
        require(job["id"] == record["id"] and job["run_id"] == lock["run_id"] and job["head_sha"] == lock["source_commit"]
                and job["name"].startswith(record["name"]) and job["conclusion"] == "success", "locked CI job not successful")
        steps = {entry["name"]: entry["conclusion"] for entry in job["steps"]}
        require(all(steps.get(name) == "success" for name in record["steps"]), "locked native/package/publication step was not successful")


def verify_assets(lock, folder):
    for name, expected in lock["assets"].items():
        path = folder / name
        require(path.is_file() and path.stat().st_size == expected["size"] and file_sha(path) == expected["sha256"],
                f"downloaded runtime asset bytes differ: {name}")
    checksums = {}
    for line in (folder / "SHA256SUMS.txt").read_text().splitlines():
        digest, name = line.split("  ", 1)
        require(name not in checksums and re.fullmatch(r"[a-f0-9]{64}", digest), "invalid checksum manifest")
        checksums[name] = digest
    for name in (lock["archive"], "update-desktop.json"):
        require(checksums.get(name) == lock["assets"][name]["sha256"], "published checksum mismatch")
    manifest = json.loads((folder / "update-desktop.json").read_text())
    require(manifest["schema"] == 1 and manifest["product_id"] == "flick-tv" and manifest["channel"] == "stable"
            and manifest["source_commit"] == lock["source_commit"] and manifest["version_name"] == lock["tag"][1:]
            and manifest["version_code"] == lock["desktop_version_code"], "published desktop manifest identity mismatch")
    mac = [item for item in manifest["platforms"] if item["platform"] == "macos-arm64"]
    require(len(mac) == 1, "published ARM64 manifest missing")
    asset = mac[0]
    expected = lock["assets"][lock["archive"]]
    require(asset["file_name"] == lock["archive"] and asset["size"] == expected["size"] and asset["sha256"] == expected["sha256"]
            and asset["download_url"] == f"https://github.com/{REPO}/releases/download/{lock['tag']}/{lock['archive']}",
            "published Mac asset metadata mismatch")
    return folder / lock["archive"]


def verify_zip(archive):
    with zipfile.ZipFile(archive) as package:
        rows = package.infolist()
        require(len(rows) <= 2000 and sum(row.file_size for row in rows) <= 512 * 1024 * 1024, "unsafe package size")
        names = set()
        for row in rows:
            p = PurePosixPath(row.filename)
            require(not p.is_absolute() and ".." not in p.parts and "\\" not in row.filename
                    and row.filename not in names and not stat.S_ISLNK(row.external_attr >> 16),
                    "unsafe package path, duplicate, or symlink")
            names.add(row.filename)
        required = {"Flick.app/Contents/Info.plist", "Flick.app/Contents/MacOS/Flick",
                    "Flick.app/Contents/MacOS/core/flicktv", "Flick.app/Contents/MacOS/core/flicktorrserver"}
        required.update(RUNTIME_PATH + name for name in ("libmpv.2.dylib", *NOTICES))
        require(required <= names, "runtime, app or notices missing from archive")
        require(not any("/mpv/amd64/" in name or "/mpv/x86_64/" in name for name in names), "unexpected Intel runtime")
        require(package.testzip() is None, "package CRC failed")


def prove_arm64(path, run=command):
    require(run("lipo", "-archs", str(path)) == "arm64", f"not ARM64-only: {path.name}")


def verify_runtime(runtime, source_commit, pin, run=command, notice_dir=None):
    require(runtime.is_dir() and not runtime.is_symlink(), "runtime directory missing")
    files = {p.name: p for p in runtime.iterdir()}
    require(all(p.is_file() and not p.is_symlink() for p in files.values()), "runtime must be a flat regular-file closure")
    if notice_dir is not None:
        require(notice_dir.is_dir() and not notice_dir.is_symlink(), "runtime notice directory missing")
        notices = {p.name: p for p in notice_dir.iterdir()}
        require(set(notices) == set(NOTICES) and all(p.is_file() and not p.is_symlink() for p in notices.values())
                and not (set(files) & set(NOTICES)), "runtime notices must be sealed separately from code")
        files.update(notices)
    require(set(NOTICES) <= set(files) and all(files[name].stat().st_size > 0 for name in NOTICES), "runtime notices missing")
    require(files["SOURCES.md"].read_bytes() == blob(source_commit, "docs/desktop-native-runtime-sources.md"), "runtime source notices differ from source commit")
    require(files["iina-archive-sha256.txt"].read_text().strip() == pin, "runtime IINA provenance mismatch")
    manifest = json.loads(files["preview-dependencies.json"].read_text())
    libraries = {name for name in files if name.endswith(".dylib")}
    require("libmpv.2.dylib" in libraries and set(manifest) == libraries and set(files) == libraries | set(NOTICES),
            "unexpected or missing runtime dependency")
    for name in sorted(libraries):
        path = files[name]
        expected = manifest[name]
        require(path.stat().st_size == expected["bytes"] and file_sha(path) == expected["sha256"], f"runtime library hash mismatch: {name}")
        require(not any(word in name for word in ("rubberband", "x264", "x265", "bluray", "luajit")), "unexpected optional non-LGPL dependency")
        prove_arm64(path, run)
        run("codesign", "--verify", "--strict", str(path))
        dependencies = run("otool", "-L", str(path)).splitlines()[1:]
        for line in dependencies:
            ref = line.strip().split(" (compatibility", 1)[0]
            require(ref.startswith(("/usr/lib/", "/System/Library/", "/Library/Apple/System/"))
                    or ref.startswith("@loader_path/") and ref[len("@loader_path/"):] in libraries,
                    f"external or missing runtime dependency: {name}")


def stage_bundle_notices(app):
    """Put LGPL text and metadata in Resources; Frameworks is for signed code."""
    runtime = app / "Contents/Frameworks/mpv/arm64"
    notice_dir = app / "Contents/Resources/mpv/arm64"
    hashes = {name: file_sha(runtime / name) for name in NOTICES}
    notice_dir.mkdir(parents=True, exist_ok=False)
    for name in NOTICES:
        (runtime / name).rename(notice_dir / name)
    return hashes


def verify_bundle_runtime(app, source, pin, run=command):
    notices = app / "Contents/Resources/mpv/arm64"
    verify_runtime(app / "Contents/Frameworks/mpv/arm64", source, pin, run, notice_dir=notices)
    provenance = json.loads((app / "Contents/Resources/Flick-build.json").read_text())
    require(provenance["native_runtime"]["notice_sha256"] == {name: file_sha(notices / name) for name in NOTICES},
            "runtime notice bytes changed while staging or signing")


def verify_anchor_app(lock, app, run=command):
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    require(info["CFBundleIdentifier"] == BUNDLE_ID and info["CFBundleShortVersionString"] == lock["tag"][1:]
            and str(info["CFBundleVersion"]) == str(lock["desktop_version_code"]), "wrong anchor app bundle")
    run("codesign", "--verify", "--deep", "--strict", str(app))
    # The existing release contract is ad-hoc signing, not an Apple Developer
    # ID certificate. Match the previously verified CodeDirectory identity.
    result = subprocess.run(["codesign", "-dv", "--verbose=4", str(app)], capture_output=True, text=True, check=True)
    signature = dict(line.split("=", 1) for line in result.stderr.splitlines() if "=" in line)
    require(signature.get("Identifier") == BUNDLE_ID and signature.get("Signature") == "adhoc"
            and signature.get("CDHash") == lock["app_cdhash"], "anchor app signature identity mismatch")
    for binary in ("Flick", "core/flicktv", "core/flicktorrserver"):
        prove_arm64(app / "Contents/MacOS" / binary, run)
    for binary in ("core/flicktv", "core/flicktorrserver"):
        metadata = run("go", "version", "-m", str(app / "Contents/MacOS" / binary))
        require("vcs.revision=" + lock["source_commit"] in metadata and "vcs.modified=false" in metadata,
                "anchor sidecar was not built from pinned source")


def checked_ref():
    current = git("rev-parse", "HEAD")
    if os.environ.get("GITHUB_SHA"):
        require(current == os.environ["GITHUB_SHA"], "checkout does not match requested source commit")
    return current


def choose_mode(lock, current, force=False, check_release=True):
    if force:
        return "native", "requested native verification"
    try:
        compatible(lock, current)
        if check_release:
            verify_release(lock)
    except (VerificationError, subprocess.SubprocessError, OSError, KeyError, ValueError) as error:
        return "native", str(error)
    return "reuse", "pinned release runtime and native input fingerprints match"


def restore(args, lock):
    compatible(lock, checked_ref())
    verify_release(lock)
    folder = args.download
    folder.mkdir(parents=True, exist_ok=False)
    command("gh", "release", "download", lock["tag"], "--repo", REPO,
            "--pattern", lock["archive"], "--pattern", "update-desktop.json", "--pattern", "SHA256SUMS.txt", "--dir", str(folder))
    archive = verify_assets(lock, folder)
    verify_zip(archive)
    extracted = folder / "extracted"
    command("ditto", "-x", "-k", str(archive), str(extracted))
    app = extracted / "Flick.app"
    verify_anchor_app(lock, app)
    runtime = app / "Contents/Frameworks/mpv/arm64"
    verify_runtime(runtime, lock["source_commit"], lock["iina_sha256"])
    shutil.copytree(runtime, args.runtime)
    verify_runtime(args.runtime, lock["source_commit"], lock["iina_sha256"])
    print(f"Reused verified ARM64 runtime only from {REPO} {lock['tag']} {lock['source_commit']} run {lock['run_id']}; this is not a new ARM64 native playback test")


def package_provenance(args, lock):
    current = checked_ref()
    app = args.app
    product = json.loads((ROOT / "app.json").read_text())
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    require(info["CFBundleIdentifier"] == BUNDLE_ID and info["CFBundleShortVersionString"] == product["versionName"]
            and str(info["CFBundleVersion"]) == str(product["desktopVersionCode"]), "current Mac app version or identity mismatch")
    for binary in ("Flick", "core/flicktv", "core/flicktorrserver"):
        path = app / "Contents/MacOS" / binary
        prove_arm64(path)
        metadata = command("go", "version", "-m", str(path))
        require("GOARCH=arm64" in metadata, "wrong Go architecture")
        if binary.startswith("core/"):
            require("vcs.revision=" + current in metadata and "vcs.modified=false" in metadata, "sidecar source commit mismatch")
        else:
            require("CGO_ENABLED=1" in metadata, "desktop native bridge was not compiled")
    runtime = app / "Contents/Frameworks/mpv/arm64"
    if args.mode == "reuse":
        compatible(lock, current)
        verify_runtime(runtime, lock["source_commit"], lock["iina_sha256"])
        source = {"mode": "reused", "source_commit": lock["source_commit"], "release": lock["tag"], "native_ci_run": lock["run_id"],
                  "native_ci_job": lock["jobs"][0]["id"], "release_archive_sha256": lock["assets"][lock["archive"]]["sha256"]}
    else:
        verify_runtime(runtime, current, args.pin)
        source = {"mode": "built_and_native_tested", "source_commit": current, "native_ci_run": os.environ["GITHUB_RUN_ID"]}
    source["notice_sha256"] = stage_bundle_notices(app)
    resources = app / "Contents/Resources"
    resources.mkdir(exist_ok=True)
    (resources / "Flick-build.json").write_text(json.dumps({"schema": 1, "product_id": product["productId"],
        "source_commit": current, "version": product["versionName"], "architecture": "arm64", "native_runtime": source}, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="operation", required=True)
    plan = subs.add_parser("plan")
    plan.add_argument("--github-output", type=Path, required=True)
    plan.add_argument("--force-native", action="store_true")
    restore_command = subs.add_parser("restore")
    restore_command.add_argument("--download", type=Path, required=True)
    restore_command.add_argument("--runtime", type=Path, required=True)
    for name in ("package", "verify-bundle-runtime"):
        package = subs.add_parser(name)
        package.add_argument("--app", type=Path, required=True)
        package.add_argument("--mode", choices=("native", "reuse"), required=True)
        package.add_argument("--pin", required=True)
    args = parser.parse_args()
    if args.operation == "plan":
        current = checked_ref()
        try:
            lock = load_lock()
            mode, reason = choose_mode(lock, current, args.force_native)
        except (VerificationError, OSError, KeyError, ValueError) as error:
            mode, reason = "native", str(error)
        runner = "macos-15-intel" if mode == "reuse" else "macos-15"
        print(f"macOS runtime mode={mode}; runner={runner}; {reason}")
        with args.github_output.open("a") as output:
            output.write(f"mode={mode}\nrunner={runner}\n")
    elif args.operation == "restore":
        restore(args, load_lock())
    elif args.operation == "package":
        package_provenance(args, load_lock() if args.mode == "reuse" else None)
    else:
        current = checked_ref()
        if args.mode == "reuse":
            lock = load_lock()
            compatible(lock, current)
            source, pin = lock["source_commit"], lock["iina_sha256"]
        else:
            source, pin = current, args.pin
        verify_bundle_runtime(args.app, source, pin)


if __name__ == "__main__":
    try:
        main()
    except (VerificationError, subprocess.SubprocessError, OSError, KeyError, ValueError) as error:
        sys.exit(f"macOS release runtime verification failed: {error}")
