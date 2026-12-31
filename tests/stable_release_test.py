"""Verify release packaging rejects wrong identity, missing ABI, and wrong signer."""
import hashlib
import json
import os
import plistlib
import xml.etree.ElementTree as ET
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]


class StableReleaseTest(unittest.TestCase):
    def test_release_version_metadata_matches_product_manifest(self):
        product = json.loads((ROOT / "app.json").read_text())
        version = product["versionName"]
        plist = plistlib.loads((ROOT / "desktop/resources/darwin/Info.plist").read_bytes())
        self.assertEqual(plist["CFBundleIdentifier"], product["applicationId"] + ".desktop")
        self.assertEqual(plist["CFBundleShortVersionString"], version)
        self.assertEqual(str(plist["CFBundleVersion"]), str(product["desktopVersionCode"]))
        wails = json.loads((ROOT / "desktop/wails.json").read_text())
        self.assertEqual(wails["info"]["productVersion"], version)
        android = ET.parse(ROOT / "android/app/src/main/res/values/strings.xml")
        self.assertEqual(android.find("string[@name='app_version']").text, version)
        self.assertIn(f'class="startup-version">版本 {version}<', (ROOT / "ui/index.html").read_text())
        self.assertIn(f'VersionName: "{version} (预览测试)"', (ROOT / "core/internal/server/updates.go").read_text())
        self.assertIn(f"docs/releases/{version}-release.md", (ROOT / "README.md").read_text())
        for suffix in ("preview", "release"):
            self.assertTrue((ROOT / "docs/releases" / f"{version}-{suffix}.md").read_text().strip())

    def test_packages_only_the_verified_signed_arm_apk(self):
        product = json.loads((ROOT / "app.json").read_text())
        self.assertEqual(product["abis"], ["arm64-v8a", "armeabi-v7a"])
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            apk = base / "release.apk"
            with zipfile.ZipFile(apk, "w") as archive:
                for abi in product["abis"]:
                    for library in ("libflicktv.so", "libflicktv-torrserver.so", "libmpv.so", "libplayer.so"):
                        archive.writestr(f"lib/{abi}/{library}", b"verified library fixture")
            certificate = base / "release.cer"
            certificate.write_bytes(b"the stable signing certificate")
            badging = base / "badging.txt"
            signature = base / "signature.txt"
            valid = (f"package: name='{product['applicationId']}' versionCode='{product['versionCode']}' versionName='{product['versionName']}'\n"
                     f"sdkVersion:'{product['minSdk']}'\n"
                     + "native-code: " + " ".join(f"'{abi}'" for abi in product["abis"]) + "\n")
            badging.write_text(valid)
            digest = hashlib.sha256(certificate.read_bytes()).hexdigest()
            signature.write_text(f"Signer #1 certificate SHA-256 digest: {digest}\n")
            output = base / "release"
            command = ["python3", str(ROOT / "scripts/package_android_release.py"), str(apk), str(output), "--tag", "v" + product["versionName"], "--badging", str(badging), "--signature", str(signature), "--certificate", str(certificate)]
            env = dict(os.environ, GITHUB_SHA="release-test-commit")
            result = subprocess.run(command, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            release_apk = next(output.glob("*.apk"))
            self.assertEqual(release_apk.name, f"flick-tv-{product['versionName']}-android-arm64-armv7.apk")
            update = json.loads((output / "update.json").read_text())
            self.assertEqual(release_apk.read_bytes(), apk.read_bytes())
            self.assertEqual(update["sha256"], hashlib.sha256(apk.read_bytes()).hexdigest())
            self.assertEqual(update["abis"], ["arm64-v8a", "armeabi-v7a"])
            self.assertEqual(update["source_commit"], "release-test-commit")

            # Run the real publication step against the Android packager's output.
            # A filename mismatch must fail here rather than after all CI builds.
            assets = base / "build/release-assets"
            shutil.copytree(output, assets)
            (base / "app.json").write_text(json.dumps(product))
            tag = "v" + product["versionName"]
            for name in (f"Flick-{tag}-macos-arm64.zip", f"Flick-{tag}-windows-x64.zip"):
                (assets / name).write_bytes(b"desktop package verified by its build job")
            workflow = (ROOT / ".github/workflows/android.yml").read_text()
            step = workflow.split("- name: Verify assets and write desktop manifest plus SHA256SUMS", 1)[1]
            script = textwrap.dedent(step.split("python3 - <<'PY'\n", 1)[1].split("\n          PY", 1)[0])
            published = subprocess.run(["python3", "-c", script], cwd=base,
                                       env=dict(env, GITHUB_REF_NAME=tag), capture_output=True, text=True)
            self.assertEqual(published.returncode, 0, published.stderr)
            desktop = json.loads((assets / "update-desktop.json").read_text())
            self.assertEqual(desktop["version_code"], product["desktopVersionCode"])
            self.assertEqual([asset["platform"] for asset in desktop["platforms"]], ["macos-arm64", "windows-amd64"])
            self.assertEqual(desktop["source_commit"], "release-test-commit")
            for line in (assets / "SHA256SUMS.txt").read_text().splitlines():
                digest, name = line.split("  ", 1)
                self.assertEqual(digest, hashlib.sha256((assets / name).read_bytes()).hexdigest())

            missing_abi = base / "missing-abi.txt"
            missing_abi.write_text(valid.replace(f"'{product['abis'][-1]}'", ""))
            missing_command = command.copy()
            missing_command[3] = str(base / "missing-abi-release")
            missing_command[7] = str(missing_abi)
            missing_result = subprocess.run(missing_command, env=env, capture_output=True, text=True)
            self.assertNotEqual(missing_result.returncode, 0)
            self.assertIn("APK does not contain all configured ABIs", missing_result.stderr)
            signature.write_text("Signer #1 certificate SHA-256 digest: wrong\n")
            signature_command = command.copy()
            signature_command[3] = str(base / "wrong-signature-release")
            signature_result = subprocess.run(signature_command, env=env, capture_output=True, text=True)
            self.assertNotEqual(signature_result.returncode, 0)
            self.assertIn("APK signature differs", signature_result.stderr)


if __name__ == "__main__":
    unittest.main()
