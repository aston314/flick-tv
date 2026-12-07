"""Verify release packaging rejects wrong identity, missing ABI, and wrong signer."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]


class StableReleaseTest(unittest.TestCase):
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
