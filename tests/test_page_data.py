import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from page_data import _Slugs, build_day_stats, pct, plural, tile_classes  # noqa: E402


class PageDataTest(unittest.TestCase):
    def test_plural(self):
        forms = ("стікер", "стікери", "стікерів")
        self.assertEqual(plural(1, *forms), "стікер")
        self.assertEqual(plural(3, *forms), "стікери")
        self.assertEqual(plural(11, *forms), "стікерів")
        self.assertEqual(plural(21, *forms), "стікер")
        self.assertEqual(plural(112, *forms), "стікерів")

    def test_pct(self):
        self.assertEqual(pct(1, 3), "33,3")
        self.assertEqual(pct(5, 0), "0")

    def test_slugs_unique_and_not_reserved(self):
        s = _Slugs()
        self.assertEqual(s.take("main"), "main-2")
        self.assertEqual(s.take("news"), "news")
        self.assertEqual(s.take("news"), "news-2")
        self.assertEqual(s.take(""), "news-3")

    def test_tile_classes(self):
        for n in range(1, 12):
            cls = tile_classes(n)
            self.assertEqual(len(cls), n)
            self.assertTrue(cls[0].startswith("main-lead"))

    def test_day_stats(self):
        hours = [0] * 24
        hours[10], hours[11] = 3, 1
        stats = {"total_messages": 4, "messages_by_hour": hours,
                 "first_message": {"time": "10:01"}, "last_message": {"time": "11:30"}}
        res = build_day_stats(stats, [["Аня", 3], ["Олег", 1]], {"photo": 1, "sticker": 1}, "22.11.2026")
        self.assertEqual(res["peak"], 10)
        self.assertIn("1 стікер ", res["kpis"][2]["text"])
        self.assertIsNone(build_day_stats({"messages_by_hour": hours}, []))


if __name__ == "__main__":
    unittest.main()
