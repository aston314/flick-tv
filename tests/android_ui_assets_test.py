"""Packaging check covers canonical assets and detects duplicate embedding."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("verify_ui", ROOT / "scripts/verify_android_ui_assets.py")
verify_ui = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verify_ui)


class AndroidUIAssetsTest(unittest.TestCase):
    def test_assets_are_shared_exactly_and_native_cores_are_independent(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            ui = root / "ui"
            font = ui / "vendor/libass/NotoSansCJKsc-Regular.otf"
            font.parent.mkdir(parents=True)
            font.write_bytes(bytes(range(256)) * 40)
            (ui / "app.js").write_text("fixture")
            expected = verify_ui.expected_assets(ui)
            self.assertIn("vendor/libass/NotoSansCJKsc-Regular.otf", expected)
            apk = root / "base.apk"

            def build(embed=False, omit=False, mutate=False):
                with zipfile.ZipFile(apk, "w") as archive:
                    for name, source in expected.items():
                        if omit and name == "app.js": continue
                        data = source.read_bytes()
                        if mutate and name == "app.js": data = b"broken"
                        archive.writestr(verify_ui.PREFIX + name, data)
                    for abi in ("arm64-v8a", "armeabi-v7a"):
                        archive.writestr(f"lib/{abi}/libflicktv.so",
                                         font.read_bytes() if embed else b"native code")

            abis = ["arm64-v8a", "armeabi-v7a"]
            build()
            self.assertEqual(verify_ui.verify(apk, ui, abis), len(expected))
            build(embed=True)
            with self.assertRaisesRegex(AssertionError, "still embeds"):
                verify_ui.verify(apk, ui, abis)
            build(omit=True)
            with self.assertRaisesRegex(AssertionError, "missing"):
                verify_ui.verify(apk, ui, abis)
            build(mutate=True)
            with self.assertRaisesRegex(AssertionError, "changed"):
                verify_ui.verify(apk, ui, abis)


if __name__ == "__main__":
    unittest.main()
