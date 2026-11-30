"""Exercise preview packaging's identity/signature failures without compiling Android."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent


class PreviewReleaseTest(unittest.TestCase):
    def test_packages_exact_bytes_and_rejects_wrong_identity(self):
        product = json.loads((ROOT / 'app.json').read_text())
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            apk, certificate = directory / 'test.apk', directory / 'test.cer'
            apk.write_bytes(b'packaged APK bytes supplied after apksigner verification')
            certificate.write_bytes(b'expected signing certificate')
            badging, signature = directory / 'badging.txt', directory / 'signature.txt'
            valid_badging = (f"package: name='{product['applicationId']}.debug.preview117' versionCode='{product['versionCode']}' versionName='{product['versionName']}-debug-117'\n"
                             f"sdkVersion:'{product['minSdk']}'\nnative-code: 'arm64-v8a'\n")
            badging.write_text(valid_badging)
            signature.write_text('Signer #1 certificate SHA-256 digest: ' + hashlib.sha256(certificate.read_bytes()).hexdigest())
            output = directory / 'release'
            command = ['python3', str(ROOT / 'scripts/package_preview_release.py'), str(apk), str(output), '--tag', f"v{product['versionName']}-preview.1", '--badging', str(badging), '--signature', str(signature), '--certificate', str(certificate)]
            env = dict(os.environ, GITHUB_SHA='test-commit')
            result = subprocess.run(command, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            manifest = json.loads((output / 'update-preview117.json').read_text())
            self.assertEqual(manifest['sha256'], hashlib.sha256(apk.read_bytes()).hexdigest())
            self.assertEqual(manifest['source_commit'], 'test-commit')
            self.assertEqual(next(output.glob('*.apk')).read_bytes(), apk.read_bytes())
            badging.write_text(valid_badging.replace('.debug.preview117', '.debug'))
            self.assertNotEqual(subprocess.run(command, env=env, capture_output=True).returncode, 0)
            badging.write_text(valid_badging)
            signature.write_text('Signer #1 certificate SHA-256 digest: wrong')
            self.assertNotEqual(subprocess.run(command, env=env, capture_output=True).returncode, 0)


if __name__ == '__main__':
    unittest.main()
