"""Offline trust-boundary regressions; never builds or runs native binaries."""
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import plistlib
import tempfile
from unittest import mock, TestCase
import zipfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("macos_runtime", ROOT / "scripts/macos_release_runtime.py")
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class MacRuntimeProvenanceTest(TestCase):
    def setUp(self):
        self.lock = runtime.load_lock()

    def test_release_provenance_accepts_only_exact_successful_published_assets_and_jobs(self):
        lock = self.lock
        release = {"id": lock["release_id"], "tag_name": lock["tag"], "draft": False, "prerelease": False,
                   "published_at": "fixture", "assets": [{"name": name, "id": asset["id"], "size": asset["size"],
                       "digest": "sha256:" + asset["sha256"], "state": "uploaded"} for name, asset in lock["assets"].items()]}
        run = {"id": lock["run_id"], "head_sha": lock["source_commit"], "head_branch": lock["tag"],
               "event": "push", "conclusion": "success", "path": ".github/workflows/android.yml"}
        db = {f"releases/tags/{lock['tag']}": release, f"actions/runs/{lock['run_id']}": run}
        for record in lock["jobs"]:
            db[f"actions/jobs/{record['id']}"] = {"id": record["id"], "run_id": lock["run_id"],
                  "head_sha": lock["source_commit"], "name": record["name"], "conclusion": "success",
                  "steps": [{"name": name, "conclusion": "success"} for name in record["steps"]]}
        runtime.verify_release(lock, db.__getitem__)
        checks = [
            (f"releases/tags/{lock['tag']}", lambda row: row.update(draft=True)),
            (f"releases/tags/{lock['tag']}", lambda row: row["assets"][0].update(digest="sha256:" + "0" * 64)),
            (f"releases/tags/{lock['tag']}", lambda row: row["assets"][0].update(id=1)),
            (f"actions/runs/{lock['run_id']}", lambda row: row.update(head_sha="0" * 40)),
            (f"actions/jobs/{lock['jobs'][0]['id']}", lambda row: row["steps"][2].update(conclusion="skipped")),
            (f"actions/jobs/{lock['jobs'][1]['id']}", lambda row: row.update(conclusion="cancelled")),
        ]
        for path, mutate in checks:
            bad = deepcopy(db)
            mutate(bad[path])
            with self.assertRaises(runtime.VerificationError):
                runtime.verify_release(lock, bad.__getitem__)

    def test_version_only_changes_normalize_but_host_config_change_does_not(self):
        name = "desktop/resources/darwin/Info.plist"
        basic = {"CFBundleIdentifier": "tv.flick.local.desktop", "CFBundleVersion": "13", "CFBundleShortVersionString": "0.1.16"}
        bumped = dict(basic, CFBundleVersion="15", CFBundleShortVersionString="0.1.18")
        self.assertEqual(runtime.normalized(name, plistlib.dumps(basic)), runtime.normalized(name, plistlib.dumps(bumped)))
        self.assertNotEqual(runtime.normalized(name, plistlib.dumps(basic)),
                            runtime.normalized(name, plistlib.dumps(dict(bumped, CFBundleIdentifier="foreign"))))
        wails = {"info": {"productVersion": "0.1.16"}, "frontend:dir": "../ui"}
        self.assertEqual(runtime.normalized("desktop/wails.json", json.dumps(wails).encode()),
                         runtime.normalized("desktop/wails.json", json.dumps(dict(wails, info={"productVersion": "0.1.18"})).encode()))
        product = {"productId": "flick-tv", "versionName": "0.1.16", "versionCode": 68, "desktopVersionCode": 13}
        self.assertEqual(runtime.normalized("app.json", json.dumps(product).encode()),
                         runtime.normalized("app.json", json.dumps(dict(product, versionName="0.1.18", versionCode=70, desktopVersionCode=15)).encode()))

    def test_native_fallback_is_selected_on_changed_source_recipe_or_failed_provenance(self):
        lock = self.lock
        anchor, current = lock["source_commit"], "fixture-current"
        # Source and recipe are verified independently for anchor and current,
        # and the fallback is the default on every failed comparison.
        with mock.patch.object(runtime, "git", side_effect=[anchor, ""]), \
             mock.patch.object(runtime, "fingerprint", side_effect=[lock["source_fingerprint"]] * 2), \
             mock.patch.object(runtime, "blob", return_value=b"fixture"), \
             mock.patch.object(runtime, "recipe_fingerprint", side_effect=[lock["anchor_recipe_sha256"], lock["recipe_sha256"]]), \
             mock.patch.object(runtime, "verify_release"):
            self.assertEqual(runtime.choose_mode(lock, current)[0], "reuse")
        for fingerprints, recipes in [
                ([lock["source_fingerprint"], "changed-native-code"], [lock["anchor_recipe_sha256"]]),
                ([lock["source_fingerprint"]] * 2, [lock["anchor_recipe_sha256"], "changed-build-recipe"])]:
            with mock.patch.object(runtime, "git", side_effect=[anchor, ""]), \
                 mock.patch.object(runtime, "fingerprint", side_effect=fingerprints), \
                 mock.patch.object(runtime, "blob", return_value=b"fixture"), \
                 mock.patch.object(runtime, "recipe_fingerprint", side_effect=recipes):
                self.assertEqual(runtime.choose_mode(lock, current)[0], "native")
        with mock.patch.object(runtime, "compatible"), mock.patch.object(runtime, "verify_release", side_effect=runtime.VerificationError("changed signing provenance")):
            self.assertEqual(runtime.choose_mode(lock, current)[0], "native")
        self.assertEqual(runtime.choose_mode(lock, current, force=True)[0], "native")

    def test_runtime_rejects_tampered_hash_intel_unsigned_or_external_dependency(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for name in runtime.NOTICES:
                (folder / name).write_bytes(b"fixture")
            original = b"synthetic non-executable dylib fixture"
            name = "libmpv.2.dylib"
            (folder / name).write_bytes(original)
            (folder / "iina-archive-sha256.txt").write_text(self.lock["iina_sha256"])
            (folder / "preview-dependencies.json").write_text(json.dumps({name: {"sha256": runtime.sha(original), "bytes": len(original)}}))
            def tools(*args):
                if args[0] == "lipo":
                    return "arm64"
                if args[0] == "codesign":
                    return ""
                return str(folder / name) + ":\n\t@loader_path/" + name + " (compatibility version 2.0.0)"
            with mock.patch.object(runtime, "blob", return_value=b"fixture"):
                runtime.verify_runtime(folder, self.lock["source_commit"], self.lock["iina_sha256"], tools)
                (folder / name).write_bytes(original + b"x")
                with self.assertRaises(runtime.VerificationError):
                    runtime.verify_runtime(folder, self.lock["source_commit"], self.lock["iina_sha256"], tools)
                (folder / name).write_bytes(original)
                for bad in (
                        lambda *args: "x86_64" if args[0] == "lipo" else tools(*args),
                        lambda *args: "/tmp/name:\n\t/opt/untrusted/lib.dylib (compatibility version 1.0.0)" if args[0] == "otool" else tools(*args),
                        lambda *args: (_ for _ in ()).throw(runtime.VerificationError("unsigned")) if args[0] == "codesign" else tools(*args)):
                    with self.assertRaises(runtime.VerificationError):
                        runtime.verify_runtime(folder, self.lock["source_commit"], self.lock["iina_sha256"], bad)
                (folder / "mpv-LGPL.txt").unlink()
                with self.assertRaises(runtime.VerificationError):
                    runtime.verify_runtime(folder, self.lock["source_commit"], self.lock["iina_sha256"], tools)

    def test_bundle_notices_move_without_rewriting_signed_libraries_or_notice_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / "Flick.app"
            code = app / "Contents/Frameworks/mpv/arm64"
            code.mkdir(parents=True)
            for name in runtime.NOTICES:
                (code / name).write_bytes(b"fixture")
            original = b"synthetic non-executable dylib fixture"
            name = "libmpv.2.dylib"
            (code / name).write_bytes(original)
            (code / "iina-archive-sha256.txt").write_text(self.lock["iina_sha256"])
            (code / "preview-dependencies.json").write_text(json.dumps({name: {"sha256": runtime.sha(original), "bytes": len(original)}}))
            def tools(*args):
                if args[0] == "lipo":
                    return "arm64"
                if args[0] == "codesign":
                    return ""
                return str(code / name) + ":\n\t@loader_path/" + name + " (compatibility version 2.0.0)"
            with mock.patch.object(runtime, "blob", return_value=b"fixture"):
                runtime.verify_runtime(code, self.lock["source_commit"], self.lock["iina_sha256"], tools)
                notice_hashes = runtime.stage_bundle_notices(app)
                notices = app / "Contents/Resources/mpv/arm64"
                provenance = app / "Contents/Resources/Flick-build.json"
                provenance.write_text(json.dumps({"native_runtime": {"notice_sha256": notice_hashes}}))
                self.assertEqual(list(code.iterdir()), [code / name])
                self.assertEqual((code / name).read_bytes(), original)
                self.assertEqual(set(notice_hashes), set(runtime.NOTICES))
                runtime.verify_bundle_runtime(app, self.lock["source_commit"], self.lock["iina_sha256"], tools)
                (notices / "mpv-LGPL.txt").write_bytes(b"changed")
                with self.assertRaisesRegex(runtime.VerificationError, "notice bytes changed"):
                    runtime.verify_bundle_runtime(app, self.lock["source_commit"], self.lock["iina_sha256"], tools)
                (notices / "mpv-LGPL.txt").write_bytes(b"fixture")
                (code / "SOURCES.md").write_bytes(b"fixture")
                with self.assertRaisesRegex(runtime.VerificationError, "sealed separately"):
                    runtime.verify_bundle_runtime(app, self.lock["source_commit"], self.lock["iina_sha256"], tools)

    def test_anchor_zip_rejects_duplicate_traversal_and_symlink_before_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "fixture.zip"
            required = {"Flick.app/Contents/Info.plist", "Flick.app/Contents/MacOS/Flick",
                        "Flick.app/Contents/MacOS/core/flicktv", "Flick.app/Contents/MacOS/core/flicktorrserver"}
            required.update(runtime.RUNTIME_PATH + name for name in ("libmpv.2.dylib", *runtime.NOTICES))
            def fixture(extra=None):
                with zipfile.ZipFile(archive, "w") as out:
                    for name in required:
                        out.writestr(name, b"fixture")
                    if extra:
                        out.writestr(extra, b"bad")
            fixture()
            runtime.verify_zip(archive)
            fixture("../escape")
            with self.assertRaises(runtime.VerificationError):
                runtime.verify_zip(archive)
            link = zipfile.ZipInfo(runtime.RUNTIME_PATH + "badlink")
            link.create_system = 3
            link.external_attr = 0o120777 << 16
            fixture(link)
            with self.assertRaises(runtime.VerificationError):
                runtime.verify_zip(archive)
