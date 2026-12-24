import base64
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("torrent_client_source", ROOT / "scripts/prepare_torrent_client.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class TorrentClientSourceTest(unittest.TestCase):
    def test_archive_is_checked_by_content_not_its_reported_download_sum(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "client.zip"
            name = "example.org/client@v1.0.0/source.go"
            original = b"package client\n"
            content_sum = hashlib.sha256(original).hexdigest()
            expected = "h1:" + base64.b64encode(hashlib.sha256(
                (content_sum + "  " + name + "\n").encode()
            ).digest()).decode()
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr(name, original)
            MODULE.verify_archive(archive, "example.org/client", "v1.0.0", expected)
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr(name, b"changed content")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                MODULE.verify_archive(archive, "example.org/client", "v1.0.0", expected)

    def test_archive_cannot_escape_the_dependency_folder(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "client.zip"
            for name in ["../outside", "example.org/client@v1.0.0/../../outside", "/absolute"]:
                with self.subTest(name=name):
                    with zipfile.ZipFile(archive, "w") as out:
                        out.writestr(name, b"invalid")
                    with self.assertRaisesRegex(ValueError, "invalid path"):
                        MODULE.verify_archive(archive, "example.org/client", "v1.0.0", "h1:ignored")


if __name__ == "__main__":
    unittest.main()
