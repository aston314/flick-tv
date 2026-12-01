#!/usr/bin/env python3
"""Package the exact CI APK after Android signature and badging verification."""
import argparse
import hashlib
import json
import pathlib
import re
import shutil

parser = argparse.ArgumentParser()
parser.add_argument('apk', type=pathlib.Path)
parser.add_argument('output', type=pathlib.Path)
parser.add_argument('--tag', required=True)
parser.add_argument('--badging', type=pathlib.Path, required=True)
parser.add_argument('--signature', type=pathlib.Path, required=True)
parser.add_argument('--certificate', type=pathlib.Path, required=True)
args = parser.parse_args()
root = pathlib.Path(__file__).resolve().parent.parent
product = json.loads((root / 'app.json').read_text())
package = product['applicationId'] + '.debug.preview117'
version = product['versionName'] + '-debug-117'
badging = args.badging.read_text()
assert re.fullmatch(r'v' + re.escape(product['versionName']) + r'-preview\.\d+', args.tag), 'Unexpected preview tag'
assert re.search(r"package: name='" + re.escape(package) + r"' versionCode='" + str(product['versionCode']) + r"' versionName='" + re.escape(version) + r"'", badging), 'APK identity/version mismatch'
assert "sdkVersion:'" + str(product['minSdk']) + "'" in badging, 'APK minimum SDK mismatch'
assert "native-code: 'arm64-v8a'" in badging, 'APK ABI mismatch'
certificate = hashlib.sha256(args.certificate.read_bytes()).hexdigest()
assert 'Signer #1 certificate SHA-256 digest: ' + certificate in args.signature.read_text(), 'APK signing identity mismatch'
name = 'flick-tv-' + product['versionName'] + '-preview117-arm64-v8a.apk'
args.output.mkdir(parents=True, exist_ok=False)
output_apk = args.output / name
shutil.copyfile(args.apk, output_apk)
digest = hashlib.sha256(output_apk.read_bytes()).hexdigest()
manifest = {
    'schema': 1, 'channel': 'preview117', 'package_name': package,
    'version_code': product['versionCode'], 'version_name': version,
    'min_sdk': product['minSdk'], 'size': output_apk.stat().st_size, 'sha256': digest,
    'certificate_sha256': certificate,
    'source_commit': __import__('os').environ['GITHUB_SHA'],
    'download_url': 'https://github.com/' + product['privateRepository'] + '/releases/download/' + args.tag + '/' + name,
    'release_notes': (root / ('docs/releases/' + product['versionName'] + '-preview.md')).read_text(),
}
(args.output / 'update-preview117.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
checksums = ''.join(hashlib.sha256(path.read_bytes()).hexdigest() + '  ' + path.name + '\n' for path in [output_apk, args.output / 'update-preview117.json'])
(args.output / 'SHA256SUMS.txt').write_text(checksums)
print(json.dumps({key: manifest[key] for key in ['package_name', 'version_code', 'version_name', 'size', 'sha256', 'certificate_sha256']}, indent=2))
