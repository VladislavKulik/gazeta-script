"""Перевірки логіки, яка не потребує мережі: нормалізація відповіді моделі, санітайзер, ігри, «Обране»."""
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("OLLAMA_API_KEY", "test")

import games  # noqa: E402
import generate  # noqa: E402
import render  # noqa: E402
import weekly  # noqa: E402


class SanitizeTest(unittest.TestCase):
    def test_removes_foreign_scripts_and_ids(self):
        self.assertEqual(generate.sanitize_text("Хеيز [220259] сказав 中文"), "Хейз сказав ")

    def test_keeps_ukrainian_punctuation_and_emoji(self):
        text = "«Ге́рой» — ок… ↪ 😂🇺🇦 ★"
        self.assertEqual(generate.sanitize_text(text), text)


class NormalizeTest(unittest.TestCase):
    def test_headline_as_string_and_single_ids(self):
        c = generate.normalize({
            "headline": "Заголовок", "body": "Текст", "illustration_message_id": "[123]",
            "articles": ["Лише заголовок"], "quotes": [{"message_id": 5}, "7"],
            "short_news": "одна новина", "jokes": "жарт 1\nжарт 2",
        })
        self.assertEqual(c["headline"]["title"], "Заголовок")
        self.assertEqual(c["headline"]["illustration_message_ids"], [123])
        self.assertEqual([q["message_id"] for q in c["quotes"]], [5, 7])
        self.assertEqual(c["short_news"], ["одна новина"])
        self.assertEqual(len(c["jokes"]), 2)

    def test_no_headline_is_error(self):
        with self.assertRaises(ValueError):
            generate.normalize({"articles": []})

    def test_resolve_drops_fake_ids_and_duplicate_media(self):
        data = {"messages": [{"id": 1, "time": "10:00", "sender": "А", "text": "[фото]", "media_id": "p1"},
                             {"id": 2, "time": "10:01", "sender": "Б", "text": "цитата"}],
                "media": {"p1": {"kind": "photo", "data": "x"}}}
        content = generate.normalize({"headline": {"title": "Т", "illustration_message_ids": [1, 999]},
                                      "articles": [{"title": "С", "illustration_message_ids": [1]}],
                                      "quotes": [2, 999]})
        res = generate.resolve(content, data)
        self.assertEqual(res["headline"]["media_ids"], ["p1"])
        self.assertEqual(res["articles"][0]["media_ids"], [])
        self.assertEqual([q["message_id"] for q in res["quotes"]], [2])

    def test_dialogue_resolves_without_title(self):
        data = {
            "messages": [
                {"id": 10, "time": "14:00", "sender": "Аня", "text": "Кава чи чай?"},
                {"id": 11, "time": "14:01", "sender": "Олег", "text": "Тільки кава!"},
                {"id": 12, "time": "14:02", "sender": "Аня", "text": "Факт"},
            ],
            "media": {},
        }
        content = generate.normalize({
            "headline": {"title": "Т", "illustration_message_ids": []},
            "dialogue": [10, 11, 999, 12],
        })
        res = generate.resolve(content, data)
        dlg = res["dialogue"]
        self.assertIsNotNone(dlg)
        self.assertNotIn("title", dlg)
        self.assertEqual([m["message_id"] for m in dlg["messages"]], [10, 11, 12])
        self.assertEqual(dlg["time_range"], "14:00 – 14:02")
        rendered = render.get_daily_dialogue("2026-11-22", {"content": res})
        self.assertNotIn("title", rendered)
        self.assertEqual(len(rendered["messages"]), 3)


class GamesTest(unittest.TestCase):
    def test_crossword_layout_is_consistent(self):
        words = games.clean_crossword_words([
            {"answer": w, "clue": f"підказка {i}"}
            for i, w in enumerate(["ДЕДЛОК", "МОНІТОР", "ШАШЛИК", "ЗАРЯДКА", "СВІТЛО", "КОПІУМ", "ОЛЕГ", "НАЗАР"])
        ])
        cw = games.build_crossword(words, seed="2026-11-22")
        self.assertIsNotNone(cw)
        grid = {}
        for e in cw["entries"]:
            dr, dc = (0, 1) if e["d"] == "a" else (1, 0)
            for k, ch in enumerate(e["ans"]):
                cell = (e["r"] + dr * k, e["c"] + dc * k)
                self.assertTrue(0 <= cell[0] < cw["h"] and 0 <= cell[1] < cw["w"])
                self.assertEqual(grid.setdefault(cell, ch), ch)  # перетини збігаються

    def test_clean_rejects_bad_words(self):
        res = games.clean_crossword_words([
            {"answer": "два слова", "clue": "x"}, {"answer": "пам'ять", "clue": "x"},
            {"answer": "кіт", "clue": "тут є кіт"}, {"answer": "Дедлок", "clue": "гра"},
        ])
        self.assertEqual([w["answer"] for w in res], ["ДЕДЛОК"])


class PicksTest(unittest.TestCase):
    def test_accepts_numeric_strings_and_skips_invalid(self):
        cands = [{"date": "2026-11-20", "title": str(i)} for i in range(5)]
        res = weekly._picks_validate({"picks": ["2", 1, "[3]", 99, True, 2]}, cands, limit=6)
        self.assertEqual([p["title"] for p in res], ["1", "0"])  # PICKS_PER_DAY=2 з одного дня


if __name__ == "__main__":
    unittest.main()
