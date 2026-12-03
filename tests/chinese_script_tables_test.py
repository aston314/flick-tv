import importlib.util
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "chinese_script_tables", ROOT / "scripts" / "generate_chinese_script_tables.py"
)
GENERATOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GENERATOR)


class ChineseScriptTablesTest(unittest.TestCase):
    def test_generated_data_is_pinned_and_reproducible_offline(self):
        self.assertEqual(GENERATOR.OUTPUT.read_text(encoding="utf-8"), GENERATOR.generate())
        self.assertEqual(
            (ROOT / "ui" / "assets" / "opencc-LICENSE.txt").read_bytes(),
            (GENERATOR.SOURCES / "LICENSE").read_bytes(),
        )

    def test_all_alternatives_self_mappings_and_conflicts_are_excluded(self):
        st = GENERATOR.read_dictionary(
            "国 國\n后 後 后\n么 麼\n麽 麼\n甲 乙\n丙 丁\n丁 戊\n乔 僑\n"
        )
        ts = GENERATOR.read_dictionary(
            "國 国\n後 后\n麼 么 麽\n么 么 幺\n麽 麽 么\n甲 己\n丁 丙\n"
        )
        simplified, traditional = GENERATOR.script_hints(st, ts)
        self.assertIn("国", simplified)
        self.assertIn("國", traditional)
        self.assertIn("後", traditional)
        for ambiguous in "后么麽甲":
            self.assertNotIn(ambiguous, simplified)
            self.assertNotIn(ambiguous, traditional)
        self.assertIn("丙", simplified)
        self.assertNotIn("乔", simplified)  # no reverse output support


if __name__ == "__main__":
    unittest.main()
