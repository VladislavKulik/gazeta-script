"""Перевірка випуску і запити до моделі з редактора (модель підмінено — мережа не потрібна)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("OLLAMA_API_KEY", "test")

import checks  # noqa: E402
import editor  # noqa: E402
import generate  # noqa: E402

CHAT = {
    "messages": [
        {"id": 1, "time": "20:11", "sender": "Ярослав Бабич", "text": "[фото] моя вечеря", "media_id": "p1"},
        {"id": 2, "time": "20:45", "sender": "Влад Дорогань", "text": "не можу з'їсти", "reply_to": 1},
        {"id": 3, "time": "20:45", "sender": "Влад Дорогань", "text": "тому 0/10"},
        {"id": 4, "time": "21:00", "sender": "Оля", "text": "[фото]", "media_id": "p2"},
    ],
    "media": {"p1": {"kind": "photo", "description": "тарілка пельменів"}, "p2": {"kind": "photo"}},
}


def paper(**over):
    c = {
        "tagline": "т",
        "headline": {"title": "Нуль із десяти", "body": "Дорогань сказав «не можу з'їсти тому 0/10» про вечерю Ярослава. " * 5,
                     "media_ids": ["p1"]},
        "articles": [],
        "quotes": [{"message_id": 2}],
        "short_news": ["а"],
        "jokes": ["б"],
        "hero_of_day": {"sender": "Влад Дорогань", "title": "", "reason": ""},
    }
    c.update(over)
    return {"content": c}


class ChecksTest(unittest.TestCase):
    def texts(self, p):
        return [x["text"] for x in checks.check(p, CHAT)]

    def test_clean_issue_has_no_warnings(self):
        self.assertEqual([x for x in checks.check(paper(), CHAT) if x["level"] != "info"], [])

    def test_made_up_quote(self):
        p = paper(articles=[{"title": "С", "body": "Оля заявила: «я обожнюю ананаси на піці» і пішла."}])
        self.assertTrue(any("ананаси" in t and "немає в чаті" in t for t in self.texts(p)))

    def test_photo_of_someone_not_mentioned(self):
        p = paper(articles=[{"title": "Вечеря", "body": "Ярослав і Влад сперечались. " * 10, "media_ids": ["p2"]}])
        self.assertTrue(any("фото надіслав Оля" in t for t in self.texts(p)))

    def test_duplicate_and_missing_media(self):
        p = paper(articles=[{"title": "С", "body": "Ярослав Бабич " * 50, "media_ids": ["p1", "zzz"]}])
        t = self.texts(p)
        self.assertTrue(any("вже стоїть у новині 1" in x for x in t))
        self.assertTrue(any("zzz" in x for x in t))

    def test_empty_title_and_unknown_hero(self):
        p = paper(headline={"title": "", "body": ""}, hero_of_day={"sender": "Хтось", "title": "", "reason": ""})
        levels = {x["level"] for x in checks.check(p, CHAT)}
        self.assertIn("error", levels)
        self.assertTrue(any("Хтось" in x for x in self.texts(p)))


class EditorModelTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.orig = (editor.DATA, editor.BAK, generate.ollama_chat, generate.DATA_DIR)
        editor.DATA = Path(self.tmp.name)
        editor.BAK = editor.DATA / "backups"
        generate.DATA_DIR = editor.DATA
        (editor.DATA / "2026-12-05.json").write_text(json.dumps(CHAT, ensure_ascii=False), "utf-8")
        (editor.DATA / "2026-12-05.newspaper.json").write_text(json.dumps(paper(), ensure_ascii=False), "utf-8")
        self.sent = {}

        def fake(system, user, schema=None):
            self.sent["user"] = user
            props = (schema or {}).get("properties", {})
            if "jokes" in props:
                return json.dumps({"jokes": ["анекдот [12345]", ""]})
            if "hero_of_day" in props:
                return json.dumps({"hero_of_day": {"sender": "Оля", "title": "З", "reason": "Р"}})
            return json.dumps({"rubric": "Їжа", "title": "Нуль", "lead": "", "body": "текст",
                               "illustration_message_ids": [2]})

        generate.ollama_chat = fake
        self.api = editor.Api()

    def tearDown(self):
        editor.DATA, editor.BAK, generate.ollama_chat, generate.DATA_DIR = self.orig
        self.tmp.cleanup()

    def test_article_regen_is_not_rejected_as_whole_paper(self):
        r = self.api.regen("2026-12-05", "content.headline")
        self.assertNotIn("error", r)
        self.assertEqual(r["new"]["media_ids"], ["p1"])  # id 2 — відповідь на фото 1

    def test_block_regen_cleans_items(self):
        r = self.api.regen_block("2026-12-05", "jokes")
        self.assertEqual(r["new"], ["анекдот"])
        self.assertEqual(r["path"], "content.jokes")
        self.assertEqual(self.api.regen_block("2026-12-05", "hero")["new"]["sender"], "Оля")

    def test_article_from_fragment_sees_only_the_fragment(self):
        r = self.api.article_from("2026-12-05", [2, 3])
        self.assertEqual(r["article"]["title"], "Нуль")
        fragment = self.sent["user"].split("Фрагмент переписки:\n")[1]
        self.assertIn("[1]", fragment)  # фото, на яке відповідали, підтягнуто як контекст
        self.assertNotIn("[4]", fragment)  # чужий шматок чату модель не бачить


if __name__ == "__main__":
    unittest.main()
