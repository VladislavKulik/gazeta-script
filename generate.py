"""Етап 2: генерація змісту газети з вивантаженого чату через хмарну модель Ollama.

Вхід:  data/YYYY-MM-DD.json            (результат export.py)
Вихід: data/YYYY-MM-DD.newspaper.json  (зміст газети + статистика, без верстки)

Запуск:
    python generate.py              -> сьогоднішня доба
    python generate.py 2026-10-03   -> конкретна дата
"""

import base64
import hashlib
import io
import json
import os
import re
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr and hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from PIL import Image
import requests
from dotenv import load_dotenv

import games
import weekly

try:
    import av

    HAS_AV = True
except ImportError:
    HAS_AV = False

load_dotenv()
TZ = ZoneInfo(os.getenv("TZ_NAME", "Europe/Kyiv"))
DATA_DIR = Path(__file__).parent / "data"

# Підключення напряму до хмари Ollama за API-ключем (локальний застосунок Ollama не потрібен).
OLLAMA_API_KEY = os.getenv("OLLAMA_API_KEY", "").strip()
OLLAMA_HOST = os.getenv("OLLAMA_HOST", "https://ollama.com").rstrip("/")
MODEL = os.getenv("OLLAMA_MODEL", "gemma4:31b")  # у режимі API — без суфікса -cloud
NEWSPAPER_NAME = os.getenv("NEWSPAPER_NAME", "Вісник Чату")
CHUNK_CHARS = int(os.getenv("CHUNK_CHARS", "150000"))  # довші дні діляться на шматки
TIMEOUT = int(os.getenv("OLLAMA_TIMEOUT", "900"))  # секунд на один запит

# Переслані пости з пабліків: показуємо моделі лише початок як контекст для обговорення
FWD_PREVIEW_CHARS = int(
    os.getenv("FWD_PREVIEW_CHARS", "200")
)  # скільки символів посту показати
FWD_WINDOW_MIN = int(
    os.getenv("FWD_WINDOW_MIN", "15")
)  # хвилин після посту, що вважаються реакцією
FWD_MIN_DISCUSSION = int(
    os.getenv("FWD_MIN_DISCUSSION", "4")
)  # мінімум реплік, щоб тема йшла в газету

# Відповіді: скільки символів повідомлення-адресата показати поруч із ↪,
# щоб моделі не доводилося шукати його за номером
REPLY_PREVIEW_CHARS = int(os.getenv("REPLY_PREVIEW_CHARS", "90"))

# Ігри
QUIZ_SIZE = int(os.getenv("QUIZ_SIZE", "6"))  # скільки питань в «Угадай цитату»
CROSSWORD_WORDS = int(
    os.getenv("CROSSWORD_WORDS", "14")
)  # скільки слів просити для кросворду


# ---------- схема відповіді моделі ----------

ARTICLE = {
    "type": "object",
    "properties": {
        "rubric": {"type": "string"},
        "title": {"type": "string"},
        "lead": {"type": "string"},
        "body": {"type": "string"},
        "illustration_message_ids": {
            "type": "array",
            "items": {"type": "integer"},
        },
    },
    "required": ["rubric", "title", "body", "illustration_message_ids"],
}


def make_schema(is_games: bool = True) -> dict:
    properties = {
        "tagline": {"type": "string"},
        "headline": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "subtitle": {"type": "string"},
                "body": {"type": "string"},
                "illustration_message_ids": {
                    "type": "array",
                    "items": {"type": "integer"},
                },
            },
            "required": ["title", "subtitle", "body", "illustration_message_ids"],
        },
        "articles": {"type": "array", "items": ARTICLE},
        "quotes": {
            "type": "array",
            "items": {"type": "integer"},
        },
        "dialogue": {
            "type": "array",
            "items": {"type": "integer"},
        },
        "short_news": {"type": "array", "items": {"type": "string"}},
        "hero_of_day": {
            "type": "object",
            "properties": {
                "sender": {"type": "string"},
                "title": {"type": "string"},
                "reason": {"type": "string"},
            },
            "required": ["sender", "title", "reason"],
        },
        "jokes": {"type": "array", "items": {"type": "string"}},
    }
    required = [
        "tagline",
        "headline",
        "articles",
        "quotes",
        "dialogue",
        "short_news",
        "hero_of_day",
        "jokes",
    ]
    if is_games:
        properties["crossword"] = {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "answer": {"type": "string"},
                    "clue": {"type": "string"},
                },
                "required": ["answer", "clue"],
            },
        }
        properties["quiz_message_ids"] = {"type": "array", "items": {"type": "integer"}}
        required.append("quiz_message_ids")

    return {"type": "object", "properties": properties, "required": required}


# ---------- промпти ----------


def make_system_prompt(name: str, date: str, is_games: bool = True) -> str:
    rules = [
        "- Мова та тон: пиши українською — агресивно, зухвало, дотепно й без цензури, у стилі цинічного бульварного таблоїда. Жодних реверансів, ввічливості чи спроб нікого не образити. Жорсткий роаст (просмажка), сарказм і глузування з тупих тейків — так; але бий суворо по поведінці, словах і діях у чаті.",
        "- Мова та алфавіт: пиши виключно українською мовою. Допускається використання латиниці лише для загальновідомих оригінальних назв (ігри, нікнейми, бренди на кшталт Deadlock, Steam, YouTube, Discord). СУВОРО ЗАБОРОНЕНО використовувати літери інших алфавітів (арабського, івриту, китайського тощо) або змішувати кирилицю з чужими символами (наприклад, жодних «Хеيز» замість «Хейз»).",
        "- Нуль дипломатії та «обох сторін»: ніколи не прирівнюй маячню до фактів. Забудь кліше на кшталт «думки розділилися» чи «все неоднозначно». Прямо називай переможців, лузерів і клоунів дня. Якщо хтось гучно сів у калюжу — винось це в заголовок.",
        "- Імена, факти та реальні мотиви: використовуй активний стан і називай конкретних винуватців срачів, ниття чи вкидів. Оцінюй історії, плани та суперечки учасників за реальними наслідками (злиті дискусії, фінансові факапи, ганьба) і справжніми мотивами (понти, копіум, заздрість, синдром вахтера), повністю ігноруючи їхні дешеві відмазки.",
        "- Прямий вердикт: оцінюй ідеї та аргументи учасників безжальною логікою, прямо маркуючи їх як рідкісну базу, чистий копіум, брейнрот або тотальне фіаско.",
        "- Жодних галюцинацій: не вигадуй подій, драми і реплік, яких не було в чаті. Сатирично перебільшувати й докручувати абсурд можна, але факти беруться виключно з логів.",
        "- Жодних id у тексті: СУВОРО ЗАБОРОНЕНО вставляти у текст статей (body), заголовків чи коротких новин (short_news) номери повідомлень у квадратних дужках типу [220259] чи [1234]! Номери повідомлень потрібні виключно для полів illustration_message_ids, quiz_message_ids, quotes та dialogue. Усередині тексту цитати оформлюються виключно словами й лапками (наприклад: Назар заявив: «я рік не стригся»), без жодних дужок із цифрами.",
        "- headline — головний заміс дня: найгучніший срач, найтупіший факап або найсмішніша тема. Заголовок (title) — короткий і панчевий (2–6 слів, звичайний регістр, не капсом). body 400–700 слів. Обов'язково цитуй учасників дослівно (вставляй прямі цитати з переписки в лапках із зазначенням автора). Детально описуй хронологію, причини і наслідки, хто що робив і як реагували інші.",
        "- articles — 3–6 розгромних статей на інші теми дня, кожна 200–450 слів, з їдкою рубрикою за змістом, коротким хлестким заголовком title (2–6 слів, звичайний регістр, не капсом) та коротким підзаголовком-тизером (lead) на 1–2 речення. Кожна стаття ОБОВ'ЯЗКОВО має містити 2–4 прямі цитати учасників (дослівно з переписки, в лапках). Описуй контекст і реакції детально. Жодних номерів [id] у тексті!",
        "- illustration_message_ids — масив id повідомлень з [фото], [gif] або [стікер], які пасують до статті. Можна 1–3 фото на статтю. Порожній масив [], якщо нічого не пасує. Бери лише id з переписки, у яких справді є медіа, і не повторюй одну ілюстрацію двічі. Обирай фото за його описом, автором і тим, хто на нього відповідав, а НЕ за тим, що воно стоїть поруч за часом.",
        "- Медіа з позначкою «вміст невідомий»: ти НЕ знаєш, що на ньому. Якщо хтось його оцінює чи коментує (наприклад, «не можу з'їсти, 0/10»), пиши лише, що X оцінив фото, яке скинув Y, — і НІКОЛИ не переносиш цю реакцію на інше фото дня, навіть якщо воно схоже за темою (їжа, скрін гри тощо). Позначка «↪ (продовжує свою відповідь …)» означає, що репліка стосується того самого повідомлення, що й попередня репліка цієї людини.",
        "- «(переслав від «X»)» — це не новина з паблику, а звичайне повідомлення учасника (своє фото, скрін з особистих): пиши про нього як про будь-яке інше повідомлення.",
        "- Хто на що відповів: зв'язок між репліками визначай ЛИШЕ за позначкою «↪ у відповідь …» (там вказано автора, id і уривок повідомлення, на яке відповіли). Повідомлення без ↪ можуть стосуватися будь-чого — не приписуй їх найближчому фото. Якщо в медіа стоїть «(прямих відповідей немає)», не пиши, що на нього хтось відповів чи його обговорювали, і не плутай його з іншим схожим фото (наприклад, двома фото їжі від різних людей): перевір id та автора.",
        "- quotes — 3–5 найепічніших або найабсурдніших реплік дня: вкажи лише message_id (текст підставиться автоматично).",
        "- dialogue — 3–6 найяскравіших послідовних реплік між 2–3 учасниками дня (живий діалог, обмін думками чи перепалка): вкажи лише масив message_ids цих реплік у хронологічному порядку. Не змішуй із quotes — тут важливий саме контекст і динаміка живої розмови (текст і автори підставляться автоматично).",
        "- short_news — 3–6 коротких новин одним реченням: максимально сухо, панчево й саркастично. Жодних медіа, жодних номерів [id].",
        "- hero_of_day — головний персонаж (або клоун) дня: ім'я точно як у переписці, саркастичне звання і жорстке, але смішне пояснення за які заслуги чи гріхи.",
    ]
    if is_games:
        rules.extend(
            [
                f"- quiz_message_ids — {QUIZ_SIZE + 2} id повідомлень для гри «Угадай, хто це ляпнув»: смішні, компрометуючі або дуже характерні репліки\n"
                "  (довжиною від 20 символів), за якими можна вгадати автора. Не беріть репліки з quotes, переслані пости,\n"
                "  медіа та повідомлення, де автор називає себе. Бажано від різних людей.",
            ]
        )
    rules.extend(
        [
            "- jokes — 5–8 коротких оригінальних анекдотів (1–3 речення кожен) з чорним гумором та гострою сатирою за мотивами тем і подій дня. Без прямого переказу реальних реплік.",
            "- tagline — зухвалий підзаголовок випуску, одне влучне речення.",
        ]
    )

    rules_str = "\n".join(rules)
    games_json = ""
    if is_games:
        games_json = """,
  "quiz_message_ids": [123, 456]"""

    return f"""Ти — безжальний, цинічний, гострий на язик і абсолютно некомпліментарний головний редактор жовтої газети «{name}», який препарує щоденні логи групового чату. Твій пріоритет — емпіричні факти з переписки, причинно-наслідкові зв'язки, жорстка просмажка (роаст) і викриття чужої маячні, а не дружня атмосфера чи чиєсь крихке его. Стався до всіх учасників чату зі здоровим скепсисом і ніколи не підтакуй хибним чи тупим тейкам.

Ти отримуєш переписку за {date} у форматі:
[id] ГГ:ХХ Ім'я: текст
[id] ГГ:ХХ Ім'я ↪ у відповідь Ім'я_адресата [id_адресата] «уривок того повідомлення»: текст
Мітки [фото], [стікер 😂], [gif], [відео], [голосове] позначають медіа. Якщо після мітки стоїть двокрапка
(наприклад, [фото: тарілка борщу зі сметаною]) — це автоматичний опис вмісту: користуйся ним, але пам'ятай, що він
може бути неточним. Мітка без опису означає, що вміст тобі невідомий — не вигадуй його.
Після медіа в дужках вказано, хто прямо на нього відповів, або «(прямих відповідей немає)».
Рядки «⤷ ПЕРЕСЛАНО з «Джерело»» — це новини й пости з пабліків, які хтось притягнув у чат. Після них у дужках
вказано розмір обговорення в чаті. Пости, які майже ніхто не обговорював, з переписки прибрано; якщо на такий
пост хтось відповів, у відповіді є його джерело й уривок.

Переслані пости:
- Сам пост НЕ є новиною газети: не переказуй його і не пиши статтю про саму новину.
- Пиши лише про те, як чат ОБГОВОРЮВАВ цей пост: диванна експертиза, істерики, суперечки, хто зганьбився в коментарях. Новину згадуй одним реченням як привід.
- Якщо обговорення менше {FWD_MIN_DISCUSSION} реплік або воно прісне й нудне, повністю ігноруй цей пост.
- Ніколи не бери переслані пости в quotes, dialogue та illustration_message_ids.

Правила редакції:
{rules_str}
Відповідай ЛИШЕ одним JSON-об'єктом, без пояснень, без привітань і без markdown-обгортки ```json. Структура СУВОРО така
(headline, hero_of_day — об'єкти; articles, quotes, short_news — масиви):
{{
  "tagline": "підзаголовок випуску",
  "headline": {{"title": "Короткий їдкий заголовок", "subtitle": "підзаголовок", "body": "текст 400-700 слів з прямими цитатами", "illustration_message_ids": [123, 456]}},
  "articles": [
    {{"rubric": "Скандали", "title": "Короткий хлесткий заголовок", "lead": "короткий вступний тизер", "body": "текст 200-450 слів з прямими цитатами", "illustration_message_ids": [789]}}
  ],
  "quotes": [123, 456],
  "dialogue": [120, 121, 122, 123],
  "short_news": ["коротка новина"],
  "hero_of_day": {{"sender": "Ім'я", "title": "звання", "reason": "за що"}},
  "jokes": ["анекдот 1", "анекдот 2"]{games_json}
}}"""


CHUNK_PROMPT = """Це фрагмент переписки дружнього чату. Стисло (до 400 слів) опиши українською:
теми розмов, ключові події, суперечки, смішні моменти і хто що казав.
ОБОВ'ЯЗКОВО зберігай у квадратних дужках id ключових повідомлень, найяскравіших реплік
і повідомлень з медіа ([фото], [gif], [стікер]), щоб редактор міг на них послатися, наприклад: «Олег [1234] заявив...».
Для кожного вартого уваги медіа вкажи id, автора, короткий опис і хто саме на нього відповів (за позначкою ↪),
наприклад: «Єгор [1250] скинув фото пельменів — відповіли Оля і Ярослав; фото Влада [1248] з піцою лишилося без відповіді».
Зв'язок «відповідь → повідомлення» бери лише з позначки ↪, а не з сусідства за часом.
Переслані пости з пабліків (⤷ ПЕРЕСЛАНО) не переказуй — лише одним реченням згадай тему і детально опиши, як чат на неї відреагував.
Пости без помітного обговорення пропускай."""


# ---------- допоміжне ----------


def minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def people_of(msgs: list[dict]) -> set[str]:
    """Імена учасників (повні й перші слова) — щоб упізнати переслане від людини в старих експортах."""
    out = set()
    for m in msgs:
        if not m.get("forwarded") and m.get("sender"):
            out.add(m["sender"])
            out.add(m["sender"].split()[0])
    return out


def is_channel_fwd(m: dict, people: set[str] | None = None) -> bool:
    """Пост із паблику (новина) — на відміну від пересланого від людини (своє фото, скрін з особистих).
    Нові експорти мають fwd_kind; для старих — евристика: джерело збігається з ім'ям учасника чату."""
    if not m.get("forwarded"):
        return False
    kind = m.get("fwd_kind")
    if kind:
        return kind == "channel"
    src = (m.get("fwd_source") or "").strip()
    sender = m.get("sender") or ""
    if src and sender and src in (sender, sender.split()[0]):
        return False  # переслав сам від себе
    return not (src and people and src in people)


def discussions(msgs: list[dict]) -> dict[int, dict]:
    """Для кожного пересланого посту рахує реакцію чату: відповіді на нього (усім ланцюжком)
    плюс повідомлення інших учасників протягом FWD_WINDOW_MIN хвилин, до наступного пересланого посту.
    """
    children: dict[int, list[int]] = {}
    for m in msgs:
        if m.get("reply_to"):
            children.setdefault(m["reply_to"], []).append(m["id"])
    by_id = {m["id"]: m for m in msgs}
    people = people_of(msgs)
    result = {}
    for i, f in enumerate(msgs):
        if not is_channel_fwd(f, people):
            continue
        ids, stack = set(), list(children.get(f["id"], []))
        while stack:  # уся гілка відповідей
            x = stack.pop()
            if x not in ids:
                ids.add(x)
                stack.extend(children.get(x, []))
        t0 = minutes(f["time"])
        for m in msgs[i + 1 :]:
            if is_channel_fwd(m, people) or minutes(m["time"]) - t0 > FWD_WINDOW_MIN:
                break
            if (
                not m.get("reply_to")
                or m["reply_to"] in ids
                or m["reply_to"] == f["id"]
            ):
                ids.add(m["id"])
        ids = {x for x in ids if x in by_id and not by_id[x].get("forwarded")}
        result[f["id"]] = {
            "messages": len(ids),
            "participants": len({by_id[x]["sender"] for x in ids}),
        }
    return result


MEDIA_TAG_RE = re.compile(r"^\[(фото|gif|стікер|відео|кружечок)")


def media_text(m: dict, media_desc: dict | None = None, unknown: bool = False) -> str:
    """Текст повідомлення в один рядок, з описом медіа всередині мітки: [фото: опис].
    unknown=True — фото/гіфку без опису позначає явно, щоб модель не «домислювала» вміст з інших фото."""
    text = (m.get("text") or "").replace("\n", " ")
    mid = m.get("media_id")
    if unknown and not (media_desc and mid in media_desc):
        text = re.sub(r"^\[(фото|gif)\]", r"[\1: вміст невідомий]", text, count=1)
        return text
    if media_desc and mid and mid in media_desc:
        desc = media_desc[mid].replace("\n", " ").replace("]", ")")
        if "[фото]" in text:
            text = text.replace("[фото]", f"[фото: {desc}]", 1)
        elif "[gif]" in text:
            text = text.replace("[gif]", f"[gif: {desc}]", 1)
        elif "[стікер" in text:
            text = re.sub(r"\[стікер([^\]]*)\]", lambda g: f"[стікер{g.group(1)}: {desc}]", text, count=1)
        elif "[відео]" in text:
            text = text.replace("[відео]", f"[відео: {desc}]", 1)
    return text


def shorten(text: str, limit: int) -> str:
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(".,:;") + "…"


def albums_of(msgs: list[dict]) -> dict[int, list[int]]:
    """{id повідомлення: [id усіх частин його альбому]} — лише для альбомів з 2+ частин.
    Нові експорти мають поле album (grouped_id з Telegram). Для старих — евристика: поспіль ідучі
    медіа однієї людини в ту саму хвилину з id підряд і тією ж відповіддю."""
    groups: list[list[dict]] = []
    if any("album" in m for m in msgs):
        by_gid: dict = {}
        for m in msgs:
            if m.get("album"):
                by_gid.setdefault(m["album"], []).append(m)
        groups = list(by_gid.values())
    else:
        cur: list[dict] = []
        for m in msgs:
            # в альбомі Telegram бувають лише фото/відео — стікер одразу після фото альбомом не є
            ok = re.match(r"^\[(фото|відео)\]", m.get("text") or "") and not m.get("forwarded")
            if (
                ok
                and cur
                and m["id"] == cur[-1]["id"] + 1
                and m["sender"] == cur[-1]["sender"]
                and m["time"] == cur[-1]["time"]
                and m.get("reply_to") == cur[0].get("reply_to")
            ):
                cur.append(m)
                continue
            if len(cur) > 1:
                groups.append(cur)
            cur = [m] if ok else []
        if len(cur) > 1:
            groups.append(cur)
    out = {}
    for g in groups:
        if len(g) > 1:
            ids = [m["id"] for m in g]
            for i in ids:
                out[i] = ids
    return out


def caption_of(m: dict) -> str:
    return re.sub(r"^\[[^\]]*\]\s*", "", m.get("text") or "").strip()


CONTINUE_MIN = int(os.getenv("CONTINUE_MIN", "2"))  # «продовження відповіді»: та сама людина, ≤ N хв


def reply_context(msgs: list[dict]) -> dict:
    """Індекси для fmt_line: повідомлення за id, хто прямо відповів на кожне повідомлення,
    і «продовження»: репліка без ↪ одразу після відповіді тієї ж людини стосується того ж
    (напр. «не можу з'їсти» ↪ фото, а далі окремим повідомленням «тому 0/10»)."""
    by_id = {m["id"]: m for m in msgs}
    people = people_of(msgs)
    replies: dict[int, list[str]] = {}
    cont: dict[int, int] = {}
    prev = None
    for m in msgs:
        if m.get("reply_to") in by_id and not is_channel_fwd(m, people):
            replies.setdefault(m["reply_to"], []).append(m["sender"])
        if is_channel_fwd(m, people):
            prev = None
            continue
        if (
            prev is not None
            and not m.get("reply_to")
            and prev["sender"] == m["sender"]
            and 0 <= minutes(m["time"]) - minutes(prev["time"]) <= CONTINUE_MIN
        ):
            target = prev.get("reply_to") if prev.get("reply_to") in by_id else cont.get(prev["id"])
            if target:
                cont[m["id"]] = target
        prev = m
    albums = albums_of(msgs)
    return {"by_id": by_id, "replies": replies, "cont": cont, "people": people, "albums": albums}


def media_desc_of(data: dict) -> dict[str, str]:
    """Описи медіа, уже збережені в data/DATE.json (без звернення до моделі)."""
    return {k: v["description"] for k, v in (data.get("media") or {}).items() if v and v.get("description")}


def fmt_line(
    m: dict, disc: dict | None = None, media_desc: dict | None = None, ctx: dict | None = None
) -> str:
    """Рядок переписки для моделі. ctx (з reply_context) додає уривок повідомлення, на яке відповіли,
    і перелік тих, хто відповів на медіа — без нього модель мусить шукати зв'язки за номерами й плутається."""
    people = ctx["people"] if ctx else None
    text = media_text(m, media_desc, unknown=bool(ctx))

    albums = ctx.get("albums", {}) if ctx else {}

    def about(parent: dict) -> str:
        preview = shorten(media_text(parent, media_desc, unknown=True), REPLY_PREVIEW_CHARS)
        if parent["id"] in albums:
            preview = f"альбом з {len(albums[parent['id']])} медіа, " + preview
        if is_channel_fwd(parent, people):
            return f"пост із «{parent.get('fwd_source') or 'паблику'}», який переслав {parent['sender']} [{parent['id']}] «{preview}»"
        return f"{parent['sender']} [{parent['id']}] «{preview}»"

    reply = ""
    if m.get("reply_to"):
        parent = ctx["by_id"].get(m["reply_to"]) if ctx else None
        if not ctx:
            reply = f" ↪{m['reply_to']}"
        elif parent is None:
            reply = " ↪ у відповідь на повідомлення з іншого дня"
        else:
            reply = f" ↪ у відповідь {about(parent)}"
    elif ctx and m["id"] in ctx["cont"]:
        parent = ctx["by_id"][ctx["cont"][m["id"]]]
        reply = f" ↪ (продовжує свою відповідь {about(parent)})"

    if m.get("forwarded") and not is_channel_fwd(m, people):
        reply = f" (переслав від «{m.get('fwd_source') or 'невідомо'}»)" + reply  # своє/особисте — звичайне повідомлення
    elif m.get("forwarded"):
        if len(text) > FWD_PREVIEW_CHARS:
            text = text[:FWD_PREVIEW_CHARS].rstrip() + "…"
        d = (disc or {}).get(m["id"], {"messages": 0, "participants": 0})
        return (
            f"[{m['id']}] {m['time']} {m['sender']} ⤷ ПЕРЕСЛАНО з «{m.get('fwd_source') or 'паблику'}»: {text} "
            f"(обговорення: {d['messages']} реплік, {d['participants']} учасників)"
        )
    tail = ""
    album = albums.get(m["id"])
    if album and m["id"] != album[0]:
        tail = f"  (частина альбому [{album[0]}])"  # підпис і відповіді — у першої частини
    elif album:
        by_id = ctx["by_id"]
        who = list(dict.fromkeys(s for i in album for s in ctx["replies"].get(i, [])))
        own = caption_of(m)
        caps = [c for c in (caption_of(by_id[i]) for i in album) if c and c != own]
        cap = f", підпис до альбому: «{shorten(' / '.join(caps), 200)}»" if caps else ""
        resp = f"прямо відповіли на альбом: {', '.join(who)}" if who else "прямих відповідей на альбом немає"
        tail = f"  (альбом з {len(album)} медіа: [{album[0]}]–[{album[-1]}]{cap}; {resp})"
    elif ctx and MEDIA_TAG_RE.match(m.get("text") or ""):
        who = list(dict.fromkeys(ctx["replies"].get(m["id"], [])))
        tail = f"  (прямо відповіли: {', '.join(who)})" if who else "  (прямих відповідей немає)"
    return f"[{m['id']}] {m['time']} {m['sender']}{reply}: {text}{tail}"


FWD_HIDE_QUIET = os.getenv("FWD_HIDE_QUIET", "1") != "0"  # 0 — показувати моделі всі пости з пабліків


def transcript_lines(msgs: list[dict], disc: dict | None = None, media_desc: dict | None = None) -> list[str]:
    """Переписка для моделі. Пости з пабліків, які чат майже не обговорював (< FWD_MIN_DISCUSSION реплік),
    не показуються зовсім — це шум. Відповіді на них лишаються зрозумілими: у них є «пост із «Х» «уривок»»."""
    ctx = reply_context(msgs)
    out = []
    for m in msgs:
        if (
            FWD_HIDE_QUIET
            and disc is not None
            and is_channel_fwd(m, ctx["people"])
            and disc.get(m["id"], {}).get("messages", 0) < FWD_MIN_DISCUSSION
        ):
            continue
        out.append(fmt_line(m, disc, media_desc, ctx))
    return out


def fit_lines(lines: list[str], limit: int, focus: list[int] | None = None) -> tuple[str, bool]:
    """Склеює рядки, не перевищуючи limit і не розрізаючи рядок навпіл.
    focus — індекси рядків, навколо яких брати вікно (для перегенерації конкретної новини).
    Повертає (текст, чи довелося обрізати)."""
    total = sum(len(x) + 1 for x in lines)
    if total <= limit:
        return "\n".join(lines), False
    if focus:
        centre = sorted(focus)[len(focus) // 2]
    else:
        centre = 0
    lo = hi = centre
    size = len(lines[centre]) + 1 if lines else 0
    while True:  # розширюємось у обидва боки, поки влазить
        grew = False
        if lo > 0 and size + len(lines[lo - 1]) + 1 <= limit:
            lo -= 1; size += len(lines[lo]) + 1; grew = True
        if hi < len(lines) - 1 and size + len(lines[hi + 1]) + 1 <= limit:
            hi += 1; size += len(lines[hi]) + 1; grew = True
        if not grew:
            break
    return "\n".join(lines[lo : hi + 1]), True


def compute_stats(data: dict) -> dict:
    """Статистику рахуємо в Python — моделі в підрахунках помиляються."""
    all_msgs, media = data["messages"], data["media"]
    msgs = [m for m in all_msgs if not m.get("forwarded")]  # переслане не рахуємо
    by_id = {m["id"]: m for m in msgs}
    by_sender = Counter(m["sender"] for m in msgs)
    by_hour = Counter(int(m["time"][:2]) for m in msgs)
    with_media = [m for m in msgs if m.get("media_id") in media]
    kinds = Counter(media[m["media_id"]]["kind"] for m in with_media)
    stickers = Counter(
        m["media_id"] for m in with_media if "sticker" in media[m["media_id"]]["kind"]
    )
    replied = Counter(m["reply_to"] for m in msgs if m.get("reply_to") in by_id)

    return {
        "total_messages": len(msgs),
        "forwarded": len(all_msgs) - len(msgs),
        "participants": len(by_sender),
        "top_senders": [{"sender": s, "count": c} for s, c in by_sender.most_common(5)],
        "messages_by_hour": [by_hour.get(h, 0) for h in range(24)],
        "busiest_hour": f"{by_hour.most_common(1)[0][0]:02d}:00" if by_hour else None,
        "media_counts": dict(kinds),
        "top_sticker": (
            {
                "media_id": stickers.most_common(1)[0][0],
                "count": stickers.most_common(1)[0][1],
            }
            if stickers
            else None
        ),
        "most_replied": [
            {
                "message_id": i,
                "replies": n,
                "sender": by_id[i]["sender"],
                "text": by_id[i]["text"],
            }
            for i, n in replied.most_common(3)
        ],
        "first_message": (
            {"time": msgs[0]["time"], "sender": msgs[0]["sender"]} if msgs else None
        ),
        "last_message": (
            {"time": msgs[-1]["time"], "sender": msgs[-1]["sender"]} if msgs else None
        ),
    }


def chunk_lines(lines: list[str], limit: int) -> list[str]:
    chunks, cur, size = [], [], 0
    for line in lines:
        if cur and size + len(line) > limit:
            chunks.append("\n".join(cur))
            cur, size = [], 0
        cur.append(line)
        size += len(line) + 1
    if cur:
        chunks.append("\n".join(cur))
    return chunks


# ---------- розпізнавання контексту медіа (фото, стікери, гіфки) ----------


class ModelAuthError(Exception):
    """Невірний ключ API. Не RuntimeError — щоб не повторювати запит тричі і щоб редактор
    отримав звичайну помилку, а не SystemExit (від якого вікно зависало на «Модель пише…»)."""

VISION_TIMEOUT = int(os.getenv("VISION_TIMEOUT", "60"))
MEDIA_CACHE_FILE = DATA_DIR / "media_cache.json"

VISION_RETRIES = int(os.getenv("VISION_RETRIES", "2"))

VISION_PROMPT = """Опиши це зображення (фото, мем, стікер або кадр з анімації/гіфки) одним-двома короткими реченнями українською мовою. Що або хто зображено: персонажі, дія, вираз обличчя/емоція, текст на картинці або суть жарту/мему.
Обов'язково назви відмітні деталі, за якими це зображення можна відрізнити від схожих: що саме за страва/предмет/гра/місце, кількість, кольори, посуд чи обстановка, видимий текст. Не пиши загально («тарілка з їжею») — пиши конкретно («тарілка пасти карбонара з беконом»).
Пиши без вступів, лише суть."""


def vision_prompt(context: str = "") -> str:
    if not context:
        return VISION_PROMPT
    return (
        VISION_PROMPT
        + f"\n\nКонтекст із чату (лише для розуміння, не переказуй його): {context}"
    )


def load_media_cache() -> dict[str, dict]:
    """Завантажує глобальний кеш описів медіа."""
    if MEDIA_CACHE_FILE.exists():
        try:
            return json.loads(MEDIA_CACHE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_media_cache(cache: dict[str, dict]):
    """Зберігає глобальний кеш описів медіа."""
    try:
        DATA_DIR.mkdir(exist_ok=True)
        MEDIA_CACHE_FILE.write_text(
            json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    except Exception as e:
        print(f"  ! не вдалося зберегти media_cache.json: {e}")


def content_hash_of_media(media_item: dict) -> str | None:
    """SHA-256 від data URI медіа. Однаковий контент → однаковий хеш."""
    data_uri = media_item.get("data") or ""
    if not data_uri:
        return None
    return hashlib.sha256(data_uri.encode("utf-8")).hexdigest()


def build_hash_index(cache: dict[str, dict]) -> dict[str, str]:
    """Будує зворотній індекс {content_hash: media_id} для швидкого пошуку дублів."""
    index: dict[str, str] = {}
    for mid, entry in cache.items():
        h = entry.get("content_hash")
        if h and entry.get("description"):
            index.setdefault(h, mid)  # перший знайдений виграє
    return index


def extract_image_b64_from_media(media_item: dict) -> str | None:
    """Витягує base64-зображення (JPEG/PNG/WebP) з медіа будь-якого типу:
    - photo: безпосередньо з data URI
    - sticker: статичний WebP безпосередньо з data URI
    - video_sticker / gif: витягує перший кадр через PyAV або PIL
    """
    data_uri = media_item.get("data") or ""
    if not data_uri or "," not in data_uri:
        return None

    kind = media_item.get("kind", "")
    header, b64 = data_uri.split(",", 1)

    # 1. Фото (JPEG/PNG) — віддаємо як є
    if kind == "photo" and ("jpeg" in header or "png" in header):
        return b64

    # 2. Анімовані стікери Lottie (application/json) — растру немає
    if kind == "animated_sticker":
        return None

    raw = None
    try:
        raw = base64.b64decode(b64)
    except Exception:
        return None

    # Будь-яке растрове зображення (WEBP-стікер, GIF, фото в іншому форматі) -> JPEG:
    # не всі vision-моделі приймають WEBP/GIF, а JPEG розуміють усі
    if "image/" in header:
        try:
            im = Image.open(io.BytesIO(raw))
            im.seek(0)
            if im.mode in ("RGBA", "LA", "P"):
                im = im.convert("RGBA")
                bg = Image.new("RGB", im.size, (255, 255, 255))  # прозорість стікера -> білий фон
                bg.paste(im, mask=im.getchannel("A"))
                im = bg
            buf = io.BytesIO()
            im.convert("RGB").save(buf, format="JPEG", quality=85)
            return base64.b64encode(buf.getvalue()).decode("ascii")
        except Exception as e:
            print(f"  ! не вдалося перетворити зображення {kind}: {e}")
            return None

    # Відео (mp4, webm) — перший кадр через PyAV
    if HAS_AV and ("video/" in header or kind in ("gif", "video_sticker")):
        try:
            container = av.open(io.BytesIO(raw))
            for frame in container.decode(video=0):
                img = frame.to_image()  # PIL Image
                buf = io.BytesIO()
                img.convert("RGB").save(buf, format="JPEG", quality=80)
                container.close()
                return base64.b64encode(buf.getvalue()).decode("ascii")
            container.close()
        except Exception as e:
            print(f"  ! не вдалося витягти кадр для {kind}: {e}")

    return None


def describe_image_b64(b64: str, context: str = "") -> str | None:
    """Відправляє base64-зображення на vision-модель і повертає короткий опис.
    context — хто надіслав і підпис: допомагає моделі назвати суть, а не загальні слова."""
    headers = {"Authorization": f"Bearer {OLLAMA_API_KEY}"}
    payload = {
        "model": MODEL,
        "stream": False,
        "messages": [
            {
                "role": "user",
                "content": vision_prompt(context),
                "images": [b64],
            }
        ],
        "options": {"temperature": 0.3},
    }
    for attempt in range(1, VISION_RETRIES + 2):
        try:
            r = requests.post(
                f"{OLLAMA_HOST}/api/chat",
                json=payload,
                headers=headers,
                timeout=VISION_TIMEOUT,
            )
            if r.status_code == 401:
                raise ModelAuthError("Помилка 401: невірний OLLAMA_API_KEY. Перевір ключ у .env")
            if r.status_code == 200:
                desc = (r.json().get("message") or {}).get("content", "").strip()
                if desc:
                    return desc
                print("(порожня відповідь)", end=" ")
            else:
                print(f"(HTTP {r.status_code}: {r.text[:120]})", end=" ")
                if 400 <= r.status_code < 500 and r.status_code != 429:
                    return None  # помилка в самому запиті — повтор не допоможе
        except requests.RequestException as e:
            print(f"(помилка мережі: {e})", end=" ")
        if attempt <= VISION_RETRIES:
            time.sleep(3 * attempt)
    return None


def describe_all_media(
    data: dict, chat_file_path: Path | None = None, skip_api: bool = False
) -> dict[str, str]:
    """Описує фото, стікери та гіфки.
    1. Перевіряє опис у data['media'][mid]['description']
    2. Перевіряє глобальний кеш data/media_cache.json
    3. Якщо skip_api=False — для нових медіа викликає vision-модель
    4. Зберігає нові описи в кеш і записує до data/{date}.json
    Повертає {media_id: опис}.
    """
    media = data.get("media", {})
    msgs = data.get("messages", [])
    cache = load_media_cache()

    candidate_ids = []
    seen = set()
    people = people_of(msgs)
    context: dict[str, str] = {}  # хто надіслав і з яким підписом — підказка для vision-моделі
    for m in msgs:
        mid = m.get("media_id")
        if mid and mid not in seen and not is_channel_fwd(m, people) and mid in media:
            seen.add(mid)
            candidate_ids.append(mid)
            caption = re.sub(r"^\[[^\]]*\]\s*", "", m.get("text") or "").strip()
            context[mid] = f"надіслав {m.get('sender', '?')}" + (
                f", підпис: «{shorten(caption, 200)}»" if caption else ""
            )

    descriptions = {}
    to_describe = []
    hash_index = build_hash_index(cache)

    for mid in candidate_ids:
        m = media[mid]
        if m.get("description"):
            descriptions[mid] = m["description"]
        elif mid in cache and cache[mid].get("description"):
            desc = cache[mid]["description"]
            descriptions[mid] = desc
            m["description"] = desc
        else:
            # Перевірка дубліката за content hash
            ch = content_hash_of_media(m)
            if ch and ch in hash_index:
                donor_mid = hash_index[ch]
                desc = cache[donor_mid]["description"]
                descriptions[mid] = desc
                m["description"] = desc
                cache[mid] = {
                    "kind": m.get("kind", "media"),
                    "description": desc,
                    "content_hash": ch,
                }
            else:
                to_describe.append(mid)

    if skip_api or not to_describe:
        if descriptions:
            print(f"Описів медіа з кешу: {len(descriptions)}")
        return descriptions

    print(
        f"Описів у кеші: {len(descriptions)}, нових медіа для розпізнавання: {len(to_describe)}"
    )
    updated = False
    failed = 0

    for i, mid in enumerate(to_describe, 1):
        m = media[mid]
        kind = m.get("kind", "media")

        if kind == "animated_sticker":
            emoji = m.get("emoji")
            desc = f"анімований стікер {emoji}" if emoji else "анімований стікер"
            descriptions[mid] = desc
            m["description"] = desc
            cache[mid] = {
                "kind": kind,
                "description": desc,
                "content_hash": content_hash_of_media(m),
            }
            updated = True
            continue

        b64 = extract_image_b64_from_media(m)
        if not b64:
            failed += 1
            continue

        print(f"  [{kind}] {i}/{len(to_describe)}...", end=" ", flush=True)
        desc = describe_image_b64(b64, context.get(mid, ""))
        if desc:
            descriptions[mid] = desc
            m["description"] = desc
            ch = content_hash_of_media(m)
            cache[mid] = {"kind": kind, "description": desc, "content_hash": ch}
            if ch:
                hash_index[ch] = mid
            updated = True
            print(desc[:60] + ("..." if len(desc) > 60 else ""))
        else:
            failed += 1
            print("(не вдалося)")

    if failed:
        print(
            f"  ! без опису лишилося медіа: {failed} — модель бачитиме їх як просту мітку [фото]. "
            "Повторний запуск generate.py спробує ще раз."
        )

    if updated:
        save_media_cache(cache)
        if chat_file_path and chat_file_path.exists():
            try:
                chat_file_path.write_text(
                    json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                print(f"  ✓ Збережено описи медіа до {chat_file_path.name}")
            except Exception as e:
                print(f"  ! не вдалося оновити {chat_file_path}: {e}")

    return descriptions


# ---------- робота з Ollama ----------


def ollama_chat(system: str, user: str, schema: dict | None = None) -> str:
    headers = {"Authorization": f"Bearer {OLLAMA_API_KEY}"}
    payload = {
        "model": MODEL,
        "stream": False,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "options": {"temperature": 0.7},
    }
    if schema:
        payload["format"] = schema

    for attempt in range(1, 4):
        try:
            r = requests.post(
                f"{OLLAMA_HOST}/api/chat",
                json=payload,
                headers=headers,
                timeout=TIMEOUT,
            )
            if r.status_code == 401:
                raise ModelAuthError("Помилка 401: невірний OLLAMA_API_KEY. Перевір ключ у .env")
            if r.status_code != 200:
                raise RuntimeError(f"HTTP {r.status_code}: {r.text[:500]}")
            return r.json()["message"]["content"]
        except (requests.RequestException, RuntimeError, KeyError) as e:
            print(f"  ! запит до моделі, спроба {attempt}/3: {e}")
            if attempt == 3:
                raise
            time.sleep(15 * attempt)


def ollama_json(system: str, user: str, schema: dict, post=None) -> dict:
    """post — функція перевірки/нормалізації відповіді; за замовчуванням — для газети."""
    post = post or normalize
    for attempt in range(1, 4):
        raw = ollama_chat(system, user, schema).strip()
        # Сира відповідь зберігається завжди — зручно для діагностики
        DATA_DIR.mkdir(exist_ok=True)
        (DATA_DIR / "last_model_response.txt").write_text(raw, encoding="utf-8")
        raw = (
            raw.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        )
        try:
            return post(json.loads(raw))
        except (json.JSONDecodeError, ValueError) as e:
            print(f"  ! модель повернула некоректну відповідь, спроба {attempt}/3: {e}")
    raise RuntimeError(
        "Модель тричі повернула некоректну відповідь — див. data/last_model_response.txt"
    )


def as_int(v) -> int:
    try:
        return int(str(v).strip().strip("[]#"))
    except (TypeError, ValueError):
        return 0


def as_int_list(v) -> list[int]:
    """Перетворює значення на список int — підтримка як масиву, так і одного числа."""
    if isinstance(v, list):
        return [as_int(x) for x in v if as_int(x)]
    val = as_int(v)
    return [val] if val else []


# ---------- нормалізація, захист від артефактів та слаги ----------

CYR_TO_LAT = {
    "а": "a",
    "б": "b",
    "в": "v",
    "г": "h",
    "ґ": "g",
    "д": "d",
    "е": "e",
    "є": "ye",
    "ж": "zh",
    "з": "z",
    "и": "y",
    "і": "i",
    "ї": "yi",
    "й": "y",
    "к": "k",
    "л": "l",
    "м": "m",
    "н": "n",
    "о": "o",
    "п": "p",
    "р": "r",
    "с": "s",
    "т": "t",
    "у": "u",
    "ф": "f",
    "х": "kh",
    "ц": "ts",
    "ч": "ch",
    "ш": "sh",
    "щ": "shch",
    "ь": "",
    "ю": "yu",
    "я": "ya",
    "ъ": "",
    "ы": "y",
    "э": "e",
}

# Поширені арабські літери, що помилково підставляються мультимовними LLM замість кирилиці
ARABIC_TO_CYRILLIC = {
    "\u064a": "й",  # ي -> й
    "\u0649": "и",  # ى -> и
    "\u0632": "з",  # ز -> з
    "\u0648": "в",  # و -> в
    "\u0631": "р",  # ر -> р
    "\u062f": "д",  # د -> д
    "\u0627": "а",  # ا -> а
    "\u0644": "л",  # ل -> л
    "\u0645": "м",  # م -> м
    "\u0646": "н",  # ن -> н
    "\u062a": "т",  # ت -> т
    "\u0628": "б",  # ب -> б
    "\u0633": "с",  # س -> с
    "\u0643": "к",  # ك -> к
    "\u062e": "х",  # خ -> х
}


# Дозволені діапазони Unicode: латиниця, кирилиця, пунктуація, символи та емодзі.
# Усе інше (арабське письмо, іврит, CJK, корейська, деванагарі…) вирізається — моделі іноді їх підмішують.
ALLOWED_RANGES = (
    (0x0000, 0x024F),  # латиниця + розширена латиниця, цифри, базова пунктуація
    (0x0300, 0x036F),  # комбіновані діакритики (зокрема наголос U+0301)
    (0x0400, 0x052F),  # кирилиця
    (0x1E00, 0x1EFF),  # додаткова розширена латиниця
    (0x2000, 0x2BFF),  # пунктуація («», —, …), валюти, стрілки, математика, геометричні фігури, дінгбати
    (0x2E00, 0x2E7F),  # додаткова пунктуація
    (0xFE00, 0xFE0F),  # селектори варіантів (емодзі-стиль)
    (0x1F000, 0x1FAFF),  # емодзі
    (0xE0020, 0xE007F),  # теги (прапори регіонів у емодзі)
)


def _allowed_char(code: int) -> bool:
    return any(lo <= code <= hi for lo, hi in ALLOWED_RANGES)


def sanitize_text(text: str) -> str:
    """Очищає текст від сторонніх писемностей (арабських, східних літер тощо)
    та прибирає згенеровані моделлю номери повідомлень у квадратних дужках типу [220259].
    """
    if not text:
        return ""
    # Видаляємо випадкові номери повідомлень у квадратних дужках типу [220294] або [1234]
    text = re.sub(r"\s*\[\d{3,}\]", "", text)

    for ar, cyr in ARABIC_TO_CYRILLIC.items():
        text = text.replace(ar, cyr)

    res = "".join(ch for ch in text if _allowed_char(ord(ch)))
    return re.sub(r" {2,}", " ", res)


def make_slug(title: str, max_words: int = 6) -> str:
    """Генерує URL-friendly slug для новини з заголовка."""
    text = title.lower()
    trans = "".join(CYR_TO_LAT.get(ch, ch) for ch in text)
    clean = re.sub(r"[^a-z0-9\s-]", "", trans)
    words = clean.split()[:max_words]
    return "-".join(words) or "news"


def extract_lead(body: str, max_chars: int = 180) -> str:
    """Витягує короткий вступний лід/тизер для картки на головній сторінці."""
    if not body:
        return ""
    paragraphs = [p.strip() for p in body.strip().split("\n\n") if p.strip()]
    first_p = paragraphs[0] if paragraphs else body.strip().split("\n")[0].strip()
    first_p = " ".join(first_p.split())
    if len(first_p) > max_chars:
        trimmed = first_p[:max_chars].rsplit(" ", 1)[0]
        return trimmed.rstrip(".,:;!?") + "…"
    return first_p


def as_text(v) -> str:
    if v is None:
        return ""
    if isinstance(v, str):
        return sanitize_text(v.strip())
    if isinstance(v, list):
        return "\n\n".join(as_text(x) for x in v if x)
    if isinstance(v, dict):
        return " ".join(as_text(x) for x in v.values() if x)
    return sanitize_text(str(v).strip())


def normalize(c) -> dict:
    """Приводить відповідь моделі до очікуваної структури, навіть якщо модель
    частково проігнорувала схему (наприклад, повернула headline рядком)."""
    if not isinstance(c, dict):
        raise ValueError("відповідь не є JSON-об'єктом")

    h = c.get("headline")
    if not isinstance(h, dict):  # модель повернула заголовок рядком
        h = {
            "title": as_text(h),
            "subtitle": c.get("subtitle", ""),
            "body": c.get("body", ""),
            "illustration_message_ids": c.get("illustration_message_ids")
            or c.get("illustration_message_id", []),
        }
    headline = {
        "title": as_text(h.get("title")),
        "subtitle": as_text(h.get("subtitle")),
        "body": as_text(h.get("body") or h.get("text")),
        "illustration_message_ids": as_int_list(
            h.get("illustration_message_ids") or h.get("illustration_message_id")
        ),
    }
    if not headline["title"]:
        raise ValueError("немає заголовка головної новини")

    articles = []
    for a in c.get("articles") or []:
        if isinstance(a, str):
            a = {"title": a}
        if not isinstance(a, dict):
            continue
        art = {
            "rubric": as_text(a.get("rubric")) or "Новини",
            "title": as_text(a.get("title")),
            "lead": as_text(a.get("lead") or a.get("subtitle")),
            "body": as_text(a.get("body") or a.get("text")),
            "illustration_message_ids": as_int_list(
                a.get("illustration_message_ids") or a.get("illustration_message_id")
            ),
        }
        if art["title"] or art["body"]:
            articles.append(art)

    quotes = []
    for q in c.get("quotes") or []:
        mid = as_int(q.get("message_id") if isinstance(q, dict) else q)
        if mid:
            quotes.append({"message_id": mid})

    raw_dlg = c.get("dialogue")
    dlg_mids = []
    if isinstance(raw_dlg, dict):
        for x in raw_dlg.get("message_ids") or []:
            mid = as_int(x.get("message_id") if isinstance(x, dict) else x)
            if mid:
                dlg_mids.append(mid)
    elif isinstance(raw_dlg, list):
        for x in raw_dlg:
            mid = as_int(x.get("message_id") if isinstance(x, dict) else x)
            if mid:
                dlg_mids.append(mid)
    dialogue = dlg_mids if dlg_mids else None

    news = c.get("short_news") or []
    if isinstance(news, str):
        news = [news]
    short_news = [as_text(n) for n in news if as_text(n)]

    hero = c.get("hero_of_day")
    if not isinstance(hero, dict):
        hero = {"sender": "", "title": as_text(hero), "reason": ""}
    hero_of_day = {k: as_text(hero.get(k)) for k in ("sender", "title", "reason")}

    jokes = c.get("jokes") or []
    if isinstance(jokes, str):
        jokes = [j for j in jokes.split("\n") if j.strip()]
    jokes = [as_text(j) for j in jokes if as_text(j)]

    crossword = [x for x in (c.get("crossword") or []) if isinstance(x, dict)]
    quiz_ids = [as_int(x) for x in (c.get("quiz_message_ids") or []) if as_int(x)]

    return {
        "tagline": as_text(c.get("tagline")),
        "headline": headline,
        "articles": articles,
        "quotes": quotes,
        "dialogue": dialogue,
        "short_news": short_news,
        "hero_of_day": hero_of_day,
        "jokes": jokes,
        "crossword_raw": crossword,
        "quiz_message_ids": quiz_ids,
    }


# ---------- перевірка відповіді ----------


def resolve(content: dict, data: dict) -> dict:
    """Перетворює id повідомлень на media_ids і справжні цитати, відкидає вигадані id,
    структурує дані для майбутнього переходу на окремі сторінки новин (slug, id, lead, cover_media_id).
    """
    by_id = {m["id"]: m for m in data["messages"]}
    people = people_of(data["messages"])
    media = data["media"]
    used = set()

    def media_of(msg_id):
        m = by_id.get(msg_id)
        if m and not m.get("media_id") and m.get("reply_to") in by_id:
            # модель вказала текстову відповідь на фото замість самого фото — беремо фото-адресата
            m = by_id[m["reply_to"]]
        mid = m.get("media_id") if m and not is_channel_fwd(m, people) else None
        if mid in media and mid not in used:
            used.add(mid)
            return mid
        return None

    def media_ids_of(msg_ids):
        """Повертає список media_id для масиву message_id."""
        result = []
        for msg_id in msg_ids or []:
            mid = media_of(msg_id)
            if mid:
                result.append(mid)
        return result

    h = content["headline"]
    h["id"] = "headline"
    h["slug"] = make_slug(h.get("title", "headline"))
    h["rubric"] = "Головне"
    h["lead"] = h.get("lead") or h.get("subtitle") or extract_lead(h.get("body", ""))
    h["media_ids"] = media_ids_of(h.pop("illustration_message_ids", []))
    h["cover_media_id"] = h["media_ids"][0] if h["media_ids"] else None

    for idx, a in enumerate(content["articles"], 1):
        a["id"] = f"article-{idx}"
        a["slug"] = make_slug(a.get("title", f"article-{idx}"))
        a["lead"] = (
            a.get("lead") or a.get("subtitle") or extract_lead(a.get("body", ""))
        )
        a["media_ids"] = media_ids_of(a.pop("illustration_message_ids", []))
        a["cover_media_id"] = a["media_ids"][0] if a["media_ids"] else None

    quotes = []
    for q in content["quotes"]:
        m = by_id.get(q["message_id"])
        if m and not m.get("forwarded") and m["text"] and not m["text"].startswith("["):
            quotes.append(
                {
                    "message_id": q["message_id"],
                    "sender": m["sender"],
                    "time": m["time"],
                    "text": m["text"],
                }
            )
    content["quotes"] = quotes

    raw_dlg = content.get("dialogue")
    dlg_ids = raw_dlg.get("message_ids") if isinstance(raw_dlg, dict) else raw_dlg
    if isinstance(dlg_ids, list) and dlg_ids:
        dlg_msgs = []
        first_sender = None
        for mid in dlg_ids:
            m = by_id.get(mid)
            if m and not m.get("forwarded") and m.get("text") and not m["text"].startswith("["):
                s = m.get("sender", "")
                if first_sender is None:
                    first_sender = s
                dlg_msgs.append(
                    {
                        "message_id": mid,
                        "sender": s,
                        "time": m.get("time", ""),
                        "text": m["text"],
                        "is_alt": (s != first_sender),
                    }
                )
        if len(dlg_msgs) >= 2:
            senders = list(dict.fromkeys(m["sender"] for m in dlg_msgs))
            t0 = dlg_msgs[0].get("time", "")
            tk = dlg_msgs[-1].get("time", "")
            time_range = f"{t0} – {tk}" if (t0 and tk and t0 != tk) else (t0 or "")
            topic = f"{senders[0]} та {senders[1]}" if len(senders) >= 2 else (senders[0] if senders else "")
            content["dialogue"] = {
                "topic": topic,
                "time_range": time_range,
                "messages": dlg_msgs,
            }
        else:
            content["dialogue"] = None
    else:
        content["dialogue"] = None
    return content


# ---------- основне ----------


def main():
    if not OLLAMA_API_KEY:
        sys.exit(
            "Не задано OLLAMA_API_KEY у файлі .env — див. інструкцію з підключення API"
        )
    date = sys.argv[1] if len(sys.argv) > 1 else datetime.now(TZ).strftime("%Y-%m-%d")
    src = DATA_DIR / f"{date}.json"
    if not src.exists():
        sys.exit(f"Немає файлу {src} — спершу запусти export.py {date}")

    t0 = time.time()
    data = json.loads(src.read_text(encoding="utf-8"))
    msgs = data["messages"]
    stats = compute_stats(data)
    out = DATA_DIR / f"{date}.newspaper.json"

    result = {
        "date": date,
        "newspaper_name": NEWSPAPER_NAME,
        "model": MODEL,
        "generated_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "stats": stats,
        "content": None,
    }

    if not msgs:
        print("За цю добу в чаті не було повідомлень — газета буде порожньою.")
        out.write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return

    disc = discussions(msgs)

    # Розпізнавання контексту медіа (фото, стікери, гіфки) з кешуванням
    skip_vision = "--no-vision" in sys.argv
    media_desc = describe_all_media(data, src, skip_api=skip_vision)

    lines = transcript_lines(msgs, disc, media_desc)
    hot = sum(1 for d in disc.values() if d["messages"] >= FWD_MIN_DISCUSSION)
    if disc:
        print(f"Пересланих постів: {len(disc)}, з помітним обговоренням: {hot}")
    transcript = "\n".join(lines)
    print(
        f"Повідомлень: {len(msgs)}, символів: {len(transcript)}, модель: {MODEL} @ {OLLAMA_HOST}"
    )

    # Довгий день: спершу підсумки по шматках, потім газета з підсумків
    if len(transcript) > CHUNK_CHARS:
        chunks = chunk_lines(lines, CHUNK_CHARS)
        print(f"Переписка довга — ділю на {len(chunks)} частин...")
        summaries = []
        for i, chunk in enumerate(chunks, 1):
            print(f"  підсумок частини {i}/{len(chunks)}...")
            summaries.append(
                f"--- Частина {i} ---\n" + ollama_chat(CHUNK_PROMPT, chunk)
            )
        material = (
            "Підсумки переписки по частинах (id повідомлень у квадратних дужках):\n\n"
            + "\n\n".join(summaries)
        )
    else:
        material = transcript

    top = ", ".join(f"{s['sender']} ({s['count']})" for s in stats["top_senders"])
    user_msg = (
        f"Статистика дня: {stats['total_messages']} повідомлень, найактивніші: {top}, "
        f"пікова година: {stats['busiest_hour']}.\n\nПереписка:\n{material}"
    )
    games_day = games.is_games_day(date)
    system = make_system_prompt(NEWSPAPER_NAME, date, games_day)
    schema = make_schema(games_day)

    print("Генерую газету...")
    content = ollama_json(system, user_msg, schema)
    result["content"] = resolve(content, data)
    c = result["content"]

    # ---------- ігри (лише у неділю) ----------
    if games_day:
        c["crossword"] = weekly.build_weekly_crossword(
            date, result, ollama_json, NEWSPAPER_NAME, count=CROSSWORD_WORDS
        )
        if not c["crossword"] and c.get("crossword_raw"):
            words = games.clean_crossword_words(c.pop("crossword_raw", []))
            c["crossword"] = games.build_crossword(words, seed=date)
        else:
            c.pop("crossword_raw", None)
        quiz_ids = c.pop("quiz_message_ids", [])
        quoted = {q["message_id"] for q in c["quotes"]}
        w_quotes, w_senders = weekly.collect_weekly_quotes(date, result)
        c["quiz"] = games.build_quiz_from_quotes(
            w_quotes, w_senders, seed=date, size=QUIZ_SIZE
        )
        if not c["quiz"]:
            c["quiz"] = games.build_quiz(
                quiz_ids, data, quoted, seed=date, size=QUIZ_SIZE
            )
        print(
            f"Кросворд: {len(c['crossword']['entries']) if c['crossword'] else 0} слів, "
            f"«Угадай цитату»: {len(c['quiz'])} питань"
        )
    else:
        c.pop("crossword_raw", None)
        c.pop("quiz_message_ids", None)
        c.pop("crossword", None)
        c.pop("quiz", None)

    # ---------- тиждень ----------
    try:
        if weekly.is_weekly_day(date):
            print("Готую «Головне за тиждень»...")
            result["weekly"] = weekly.build_weekly(
                date, result, ollama_json, NEWSPAPER_NAME
            )
        result["word"] = games.word_of_day(date, ollama_json)
        if result.get("word"):
            print(
                f"Слово дня ({result['word']['id']}): {len(result['word']['word'])} літер"
            )
    except Exception as e:  # тижневі блоки не повинні ламати щоденний випуск
        print(f"  ! тижневі блоки / Wordle пропущено: {e}")

    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nГотово за {time.time() - t0:.0f} с -> {out}")
    print(f"Головна: {c['headline']['title']}")
    for a in c["articles"]:
        img_mark = f"  [медіа: {len(a['media_ids'])}]" if a.get("media_ids") else ""
        print(f"  [{a['rubric']}] {a['title']}{img_mark}")
    print(
        f"Діалог дня: {'так' if c.get('dialogue') else 'ні'}, "
        f"цитат: {len(c['quotes'])}, коротких новин: {len(c['short_news'])}, "
        f"герой дня: {c['hero_of_day']['sender']}, анекдотів: {len(c['jokes'])}"
    )


if __name__ == "__main__":
    try:
        main()
    except ModelAuthError as e:
        sys.exit(str(e))
