"""Контекст для моделі: хто кому відповів, які фото без відповідей, і розмітка жирного/курсиву."""
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("OLLAMA_API_KEY", "test")

import generate  # noqa: E402
import render  # noqa: E402

MSGS = [
    {"id": 1, "time": "12:00", "sender": "Оля", "text": "[фото]", "media_id": "p1"},
    {"id": 2, "time": "12:01", "sender": "Влад", "text": "[фото] моя вечеря", "media_id": "p2"},
    {"id": 3, "time": "12:02", "sender": "Єгор", "text": "виглядає смачно", "reply_to": 1},
    {"id": 4, "time": "12:03", "sender": "Назар", "text": "а це про вчора", "reply_to": 999},
]
DESC = {"p1": "тарілка борщу зі сметаною", "p2": "піца з ананасами"}


class TranscriptTest(unittest.TestCase):
    def setUp(self):
        self.lines = generate.transcript_lines(MSGS, {}, DESC)

    def test_reply_shows_author_id_and_preview_of_target(self):
        self.assertIn("↪ у відповідь Оля [1] «[фото: тарілка борщу зі сметаною]»", self.lines[2])

    def test_media_lists_who_replied_or_says_nobody(self):
        self.assertTrue(self.lines[0].endswith("(прямо відповіли: Єгор)"))
        self.assertTrue(self.lines[1].endswith("(прямих відповідей немає)"))
        self.assertIn("[фото: піца з ананасами] моя вечеря", self.lines[1])

    def test_reply_to_message_outside_the_day(self):
        self.assertIn("з іншого дня", self.lines[3])

    def test_old_signature_still_works(self):
        self.assertEqual(generate.fmt_line(MSGS[2]), "[3] 12:02 Єгор ↪1: виглядає смачно")

    def test_fit_lines_never_cuts_a_line_and_centres_on_focus(self):
        lines = [f"[{i}] рядок номер {i}" for i in range(100)]
        text, cut = generate.fit_lines(lines, 200, focus=[50])
        self.assertTrue(cut)
        self.assertLessEqual(len(text), 200)
        self.assertIn("[50] рядок номер 50", text)
        self.assertTrue(all(x in lines for x in text.split("\n")))
        self.assertEqual(generate.fit_lines(lines[:3], 10_000), ("\n".join(lines[:3]), False))


class ForwardAndContinuationTest(unittest.TestCase):
    """Випадок 05.12: «не можу з'їсти» ↪ переслане фото без опису, далі «тому 0/10» окремим повідомленням,
    а модель приписала оцінку єдиному описаному фото їжі (піца іншої людини)."""

    MSGS = [
        {"id": 10, "time": "20:11", "sender": "Ярослав Бабич", "text": "[фото]", "forwarded": True, "fwd_source": "Ярослав"},
        {"id": 11, "time": "20:11", "sender": "Ярослав Бабич", "text": "мнение"},
        {"id": 12, "time": "20:45", "sender": "Влад", "text": "не можу з'їсти", "reply_to": 10},
        {"id": 13, "time": "20:45", "sender": "Влад", "text": "тому 0/10"},
        {"id": 14, "time": "21:08", "sender": "Прус", "text": "[відео] новина", "forwarded": True, "fwd_source": "Канал"},
        {"id": 15, "time": "21:09", "sender": "Влад", "text": "ну таке", "reply_to": 14},
        {"id": 16, "time": "23:18", "sender": "Олександр", "text": "[фото]", "media_id": "pizza"},
    ]

    def setUp(self):
        self.lines = generate.transcript_lines(self.MSGS, generate.discussions(self.MSGS), {"pizza": "коробка піци"})

    def test_self_forward_is_a_normal_message_with_unknown_photo(self):
        self.assertEqual(
            self.lines[0],
            "[10] 20:11 Ярослав Бабич (переслав від «Ярослав»): [фото: вміст невідомий]  (прямо відповіли: Влад)",
        )

    def test_continuation_points_to_same_photo(self):
        self.assertIn("↪ (продовжує свою відповідь Ярослав Бабич [10]", self.lines[3])

    def test_quiet_channel_post_is_hidden_but_reply_keeps_context(self):
        self.assertFalse(any("ПЕРЕСЛАНО" in x for x in self.lines))  # 1 репліка < FWD_MIN_DISCUSSION
        self.assertIn("пост із «Канал», який переслав Прус [14] «[відео] новина»", self.lines[4])

    def test_discussed_channel_post_stays(self):
        msgs = self.MSGS[:5] + [
            {"id": 20 + i, "time": "21:09", "sender": f"Л{i}", "text": "ого", "reply_to": 14} for i in range(4)
        ]
        lines = generate.transcript_lines(msgs, generate.discussions(msgs), {})
        self.assertTrue(any("⤷ ПЕРЕСЛАНО з «Канал»" in x for x in lines))

    def test_other_photo_has_no_replies(self):
        self.assertTrue(self.lines[-1].endswith("(прямих відповідей немає)"))

    def test_fwd_kind_from_new_export_wins(self):
        m = {"forwarded": True, "fwd_kind": "channel", "fwd_source": "Ярослав", "sender": "Ярослав Бабич"}
        self.assertTrue(generate.is_channel_fwd(m))
        self.assertFalse(generate.is_channel_fwd({**m, "fwd_kind": "person", "fwd_source": "Канал"}))


class AlbumTest(unittest.TestCase):
    MSGS = [
        {"id": 1, "time": "23:49", "sender": "Прус", "text": "[фото] @nick", "media_id": "a"},
        {"id": 2, "time": "23:49", "sender": "Прус", "text": "[фото] моя найважча гра", "media_id": "b"},
        {"id": 3, "time": "23:49", "sender": "Прус", "text": "[стікер 😂]", "media_id": "s"},
        {"id": 4, "time": "23:50", "sender": "Оля", "text": "300 годин?!", "reply_to": 2},
    ]

    def test_heuristic_groups_photos_but_not_sticker(self):
        self.assertEqual(generate.albums_of(self.MSGS), {1: [1, 2], 2: [1, 2]})

    def test_first_part_has_caption_and_replies_of_whole_album(self):
        lines = generate.transcript_lines(self.MSGS, {}, {"a": "профіль гравця", "b": "таблиця матчу"})
        self.assertIn("альбом з 2 медіа: [1]–[2], підпис до альбому: «моя найважча гра»; прямо відповіли на альбом: Оля", lines[0])
        self.assertIn("(частина альбому [1])", lines[1])
        self.assertIn("«альбом з 2 медіа, [фото: таблиця матчу]", lines[3])

    def test_grouped_id_from_new_export(self):
        msgs = [dict(m, album=None) for m in self.MSGS]
        self.assertEqual(generate.albums_of(msgs), {})  # без grouped_id це окремі фото
        msgs[0]["album"] = msgs[2]["album"] = 77
        self.assertEqual(generate.albums_of(msgs)[3], [1, 3])


class ResolveFallbackTest(unittest.TestCase):
    def test_text_reply_to_photo_resolves_to_that_photo(self):
        data = {"messages": MSGS, "media": {"p1": {"kind": "photo"}, "p2": {"kind": "photo"}}}
        content = generate.normalize({"headline": {"title": "Т", "illustration_message_ids": [3]}})
        self.assertEqual(generate.resolve(content, data)["headline"]["media_ids"], ["p1"])


class AuthErrorTest(unittest.TestCase):
    def test_401_raises_exception_not_system_exit(self):
        class R:
            status_code, text = 401, ""

        orig = generate.requests.post
        generate.requests.post = lambda *a, **k: R()
        try:
            with self.assertRaises(generate.ModelAuthError):
                generate.ollama_chat("s", "u")
        finally:
            generate.requests.post = orig


class MarksTest(unittest.TestCase):
    def test_bold_italic_and_escaping(self):
        html = str(render.paragraphs("**Жирно** і *курсив* <b>x</b>\n\nДругий"))
        self.assertEqual(
            html,
            "<p><strong>Жирно</strong> і <em>курсив</em> &lt;b&gt;x&lt;/b&gt;</p><p>Другий</p>",
        )

    def test_nomarks_and_lone_asterisk(self):
        self.assertEqual(render.nomarks("**a** *b*"), "a b")
        self.assertEqual(str(render.inline("5 * 3 = 15")), "5 * 3 = 15")


if __name__ == "__main__":
    unittest.main()
