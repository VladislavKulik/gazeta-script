"""Етап 3: верстка газети в один самодостатній HTML-файл.

Вхід:  data/YYYY-MM-DD.json            (export.py — повідомлення і медіа)
       data/YYYY-MM-DD.newspaper.json  (generate.py — тексти газети і статистика)
       template.html                   (шаблон верстки — дизайн міняється тут)
Вихід: output/Газета {name} Випуск №{issue} DD-MM-YYYY.html

Шаблон збирається прямо тут з папки src/ (template.html + style.css + app.js), окремий build.py не потрібен.
Якщо папки src/ немає — береться готовий template.html.

Запуск:
    python render.py              -> сьогоднішня доба
    python render.py 2026-10-03   -> конкретна дата
    --no-min       не мінімізувати CSS/JS (для налагодження в DevTools)
    --build-only   лише зібрати шаблон -> template.html (без рендеру газети)
    --pdf          рендерити PDF-версію випуску (за замовчуванням вимкнено)
    --pdf-dark     рендерити PDF у темній темі (за замовчуванням — світла)
    --no-optimize  не стискати медіа (швидше, але файл більший)
    --no-open      не відкривати готовий файл (Windows)
"""

import base64
import zlib
from collections import Counter
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import date as Date, datetime, timedelta
from pathlib import Path

from generate import extract_lead
from page_data import build_day_stats, build_news, build_week_stats, plural
from optimize_media import optimize_media, make_posters, ensure_media_dimensions
from games import (
    WORDLE_STRICT,
    build_quiz_from_quotes,
    cached_word,
    is_games_day,
    load_wordlist,
    obf,
    word_of_day,
)
from weekly import (
    _days,
    _load,
    collect_weekly_quotes,
    get_weekly_picks_fallback,
    is_weekly_day,
)
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from jinja2 import Environment, FileSystemLoader, select_autoescape
from markupsafe import Markup, escape

load_dotenv()
BASE = Path(__file__).parent
DATA_DIR = BASE / "data"
OUT_DIR = BASE / "output"
TZ = ZoneInfo(os.getenv("TZ_NAME", "Europe/Kyiv"))
NEWSPAPER_START = os.getenv(
    "NEWSPAPER_START", ""
).strip()  # дата першого випуску -> номер випуску
WORDLE_PACKED = os.getenv("WORDLE_PACKED", "").strip() in ("1", "true", "yes")  # пакований словник Wordle (-230 КБ)
GALLERY_MAX = int(os.getenv("GALLERY_MAX", "12"))  # скільки фото/гіфок у «Фото дня»

# ── Розділи головної сторінки (порядок і приховування задає редактор у paper["layout"]) ──
# Розділ → рубрики всередині нього. Порядок розділів підтримує стандартний шаблон (src/template.html);
# приховування рубрик працює на рівні даних, тож і в будь-якому іншому шаблоні.
SECTIONS = {
    "main": [],  # «Головне» — новини, не ховається
    "overheard": ["dialogue", "quotes"],  # «Підслухано в чаті»
    "more": ["hero", "sticker", "short", "jokes"],  # «Ще за день»
    "stats": [],  # «Цифри дня»
    "gallery": [],  # «Фото та відео за день»
    "games": ["wordle"],  # «Ігри»
}
DEFAULT_ORDER = list(SECTIONS)


def issue_number(day: str, paper: dict | None = None) -> int | None:
    """Номер випуску: ручний з paper["issue"], інакше від NEWSPAPER_START."""
    manual = (paper or {}).get("issue")
    if isinstance(manual, int) and manual > 0:
        return manual
    if isinstance(manual, str) and manual.strip().isdigit() and int(manual) > 0:
        return int(manual)
    if NEWSPAPER_START:
        n = (Date.fromisoformat(day) - Date.fromisoformat(NEWSPAPER_START)).days + 1
        return n if n >= 1 else None  # дата раніше за NEWSPAPER_START — номера немає
    return None


def page_layout(paper: dict) -> tuple[list[str], set[str]]:
    """(видимі розділи в потрібному порядку, приховані ключі розділів і рубрик)."""
    lay = paper.get("layout") or {}
    hidden = {h for h in (lay.get("hidden") or []) if isinstance(h, str)}
    hidden.discard("main")
    order = [k for k in (lay.get("order") or []) if k in SECTIONS]
    order += [k for k in DEFAULT_ORDER if k not in order]  # нові розділи — у кінець
    for sec, rubrics in SECTIONS.items():
        if sec in hidden:
            hidden |= set(rubrics)  # прихований розділ ховає всі свої рубрики
    return [k for k in order if k not in hidden], hidden

MONTHS = [
    "січня",
    "лютого",
    "березня",
    "квітня",
    "травня",
    "червня",
    "липня",
    "серпня",
    "вересня",
    "жовтня",
    "листопада",
    "грудня",
]
WEEKDAYS = ["понеділок", "вівторок", "середа", "четвер", "пʼятниця", "субота", "неділя"]


SRC_DIR = BASE / "src"
FONTS_DIR = SRC_DIR / "fonts"
# (файл, family, діапазон символів, діапазон ваг[, стиль]) — лише кирилиця й латиниця
FONT_FACES = [
    (
        "onest-cyr.woff2",
        "Onest",
        "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116",
        "100 900",
    ),
    (
        "onest-lat.woff2",
        "Onest",
        "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2190-2193",
        "100 900",
    ),
    (
        "unbounded-cyr.woff2",
        "Unbounded",
        "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116",
        "200 900",
    ),
    (
        "unbounded-lat.woff2",
        "Unbounded",
        "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2190-2193",
        "200 900",
    ),
]


def _font_dirs() -> list[Path]:
    """Де шукати папку fonts/: у src/fonts, поруч зі скриптом, на рівень вище (корінь проєкту), у поточній папці."""
    dirs = []
    for d in (SRC_DIR / "fonts", BASE / "fonts", BASE.parent / "fonts", Path.cwd() / "fonts"):
        if d.is_dir() and d not in dirs:
            dirs.append(d)
    return dirs


def fonts_css() -> str:
    """Готовий блок <style> з @font-face, де woff2 вбудовані як base64: шрифт є до першого кадру,
    верстка не стрибає, інтернет не потрібен. Порожній рядок, якщо шрифтів немає —
    тоді шаблон підключить їх з Google Fonts."""
    dirs = _font_dirs()
    out, missing = [], []
    for face in FONT_FACES:
        fname, family, rng, weights = face[:4]
        style = face[4] if len(face) > 4 else "normal"
        f = next((d / fname for d in dirs if (d / fname).exists()), None)
        if not f:
            missing.append(fname)
            continue
        b64 = base64.b64encode(f.read_bytes()).decode("ascii")
        out.append(
            f"@font-face{{font-family:'{family}';font-style:{style};font-weight:{weights};font-display:block;"
            f"src:url(data:font/woff2;base64,{b64}) format('woff2');unicode-range:{rng}}}"
        )
    if missing:
        where = ", ".join(str(d) for d in (dirs or [BASE / "fonts"]))
        print(
            f"  УВАГА: шрифти не вбудовано, немає {', '.join(missing)} (шукав у: {where}) — буде Google Fonts"
        )
        return ""
    return "<style>" + "\n".join(out) + "</style>"


# ── Збірка шаблону з src/ ─────────────────────────────────────────────────────
SRC_DIR = BASE / "src"
TEMPLATES_DIR = BASE / "templates"
BUILT_TEMPLATE = BASE / "template.html"
CSS_MARK = "/*@@CSS@@*/"
JS_MARK = "{# @@JS@@ #}"


def _esbuild_cmd():
    exe = shutil.which("esbuild")
    if exe:
        return [exe]
    npx = shutil.which("npx")
    if npx:
        # npx є майже на кожній машині з Node, але esbuild локально може й не бути —
        # тоді `npx --no-install esbuild` падає, і рендер зупинявся б через sys.exit у _minify
        cmd = [npx, "--no-install", "esbuild"]
        try:
            r = subprocess.run(cmd + ["--version"], capture_output=True, text=True, timeout=30)
            if r.returncode == 0:
                return cmd
        except (OSError, subprocess.TimeoutExpired):
            pass
    return None


def _minify(code: str, loader: str, cmd: list) -> str:
    args = cmd + ["--minify", f"--loader={loader}", "--charset=utf8", "--legal-comments=none"]
    # скрипт без модулів: імена верхнього рівня (toggleTheme, closeAppModal…) мають лишитись глобальними
    args += ["--target=es2017"] if loader == "js" else ["--target=chrome90,safari14,firefox90"]
    r = subprocess.run(args, input=code, capture_output=True, text=True, encoding="utf-8")
    if r.returncode != 0:
        sys.exit(f"esbuild ({loader}) впав:\n{r.stderr}")
    return r.stdout.strip()


def _resolve_template(spec: str | None) -> Path | None:
    """Повертає шлях до .html або теки шаблону в templates/ (або None для стандартного)."""
    if not spec or spec == "default":
        return None
    candidates = [
        TEMPLATES_DIR / spec,
        TEMPLATES_DIR / f"{spec}.html",
        BASE / spec,
        Path(spec),
    ]
    for p in candidates:
        if (p.is_dir() and (p / "template.html").is_file()) or p.is_file():
            return p
    sys.exit(f"Шаблон не знайдено: {spec}")


def _assemble_template(
    tpl_path: Path, css_path: Path, js_path: Path, minify: bool, require_marks: bool
) -> str:
    tpl = tpl_path.read_text(encoding="utf-8")
    need_css = require_marks or CSS_MARK in tpl
    need_js = require_marks or JS_MARK in tpl
    if need_css and not css_path.is_file():
        sys.exit(f"Не знайдено {css_path} для заглушки {CSS_MARK!r}")
    if need_js and not js_path.is_file():
        sys.exit(f"Не знайдено {js_path} для заглушки {JS_MARK!r}")
    css = css_path.read_text(encoding="utf-8") if need_css else ""
    js = js_path.read_text(encoding="utf-8") if need_js else ""

    for mark, active in ((CSS_MARK, need_css), (JS_MARK, need_js)):
        if active and tpl.count(mark) != 1:
            sys.exit(f"У {tpl_path.name} має бути рівно одна заглушка {mark!r}, знайдено {tpl.count(mark)}")
    for name, code, active in (("style.css", css, need_css), ("app.js", js, need_js)):
        if active and re.search(r"\{%\s*endraw\s*%\}", code):
            sys.exit(f"{name} містить {{% endraw %}} — це зламає блок raw")

    if minify and (need_css or need_js):
        cmd = _esbuild_cmd()
        if cmd:
            if need_css:
                css = _minify(css, "css", cmd)
            if need_js:
                js = _minify(js, "js", cmd)
        else:
            print("  УВАГА: esbuild не знайдено — шаблон збирається без мінімізації (npm i -g esbuild)")

    if need_css:
        tpl = tpl.replace(CSS_MARK, "{% raw %}" + css + "{% endraw %}")
    if need_js:
        tpl = tpl.replace(JS_MARK, "{% raw %}" + js + "{% endraw %}")
    return tpl


def build_template(minify: bool = True, template_spec: str | None = None) -> str:
    """Збирає текст Jinja-шаблону: src/template.html + src/style.css + src/app.js (або з templates/).
    CSS і JS вставляються всередину {% raw %}…{% endraw %}, тому Jinja їх не чіпає.
    Мінімізація потребує esbuild (npm i -g esbuild); без нього збирається без мінімізації з попередженням.
    Якщо src/ немає — повертає готовий template.html."""
    target = _resolve_template(template_spec)
    if target is not None:
        if target.is_dir():
            css_path = target / "style.css" if (target / "style.css").is_file() else SRC_DIR / "style.css"
            js_path = target / "app.js" if (target / "app.js").is_file() else SRC_DIR / "app.js"
            return _assemble_template(target / "template.html", css_path, js_path, minify, require_marks=False)
        return _assemble_template(target, SRC_DIR / "style.css", SRC_DIR / "app.js", minify, require_marks=False)

    if not (SRC_DIR / "template.html").exists():
        if not BUILT_TEMPLATE.exists():
            sys.exit(f"Немає ні {SRC_DIR}/, ні {BUILT_TEMPLATE.name}")
        return BUILT_TEMPLATE.read_text(encoding="utf-8")

    return _assemble_template(
        SRC_DIR / "template.html", SRC_DIR / "style.css", SRC_DIR / "app.js", minify, require_marks=True
    )


def _extract_template_arg(argv: list[str]) -> tuple[str | None, list[str]]:
    template_spec = None
    rest: list[str] = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--template":
            if i + 1 >= len(argv):
                sys.exit("Після --template вкажи назву або шлях до шаблону")
            template_spec = argv[i + 1]
            i += 2
            continue
        if a.startswith("--template="):
            template_spec = a.split("=", 1)[1]
            i += 1
            continue
        rest.append(a)
        i += 1
    return template_spec, rest


def pack_words(words) -> str | None:
    """Упаковує словник Wordle: відсортовані слова, кожне як «цифра = спільний префікс із попереднім» + хвіст
    (front coding), далі deflate-raw і base64. ≈10× менше за простий список; розпаковує скрипт сторінки.
    None — якщо упакувати не можна (слово з цифрою або спільний префікс довший за 9) -> лишається звичайний список."""
    prev, parts = "", []
    for w in sorted(set(words)):
        if any(ch.isdigit() or ch.isspace() for ch in w):
            return None
        k = 0
        while k < len(w) and k < len(prev) and w[k] == prev[k]:
            k += 1
        if k > 9:
            return None
        parts.append(f"{k}{w[k:]}")
        prev = w
    co = zlib.compressobj(9, zlib.DEFLATED, -15)
    raw = co.compress("".join(parts).encode("utf-8")) + co.flush()
    return base64.b64encode(raw).decode("ascii")


def ua_date(d: Date) -> str:
    return f"{WEEKDAYS[d.weekday()]}, {d.day} {MONTHS[d.month - 1]} {d.year}"


def format_period(range_str: str) -> str:
    """Форматує рядок діапазону тижня (наприклад '05.10 – 11.10.2026') у вигляд '5–11 жовтня'."""
    m = re.search(
        r"(\d{1,2})\.(\d{1,2})\s*[–-]\s*(\d{1,2})\.(\d{1,2})\.?(\d{4})?",
        range_str or "",
    )
    if m:
        d1, m1 = int(m.group(1)), int(m.group(2))
        d2, m2 = int(m.group(3)), int(m.group(4))
        if 1 <= m1 <= 12 and 1 <= m2 <= 12:
            if m1 == m2:
                return f"{d1}–{d2} {MONTHS[m2 - 1]}"
            return f"{d1} {MONTHS[m1 - 1]} – {d2} {MONTHS[m2 - 1]}"
    return range_str or ""


def format_headline_date(h: dict) -> str:
    """Форматує дату для 'День за днем': 'Понеділок, 5 жовтня'."""
    d_str = h.get("date")
    if d_str:
        try:
            d = Date.fromisoformat(d_str)
            wday = h.get("weekday") or WEEKDAYS[d.weekday()]
            return f"{wday.capitalize()}, {d.day} {MONTHS[d.month - 1]}"
        except Exception:
            pass
    return h.get("label", "")


def get_weekly_meme(day: str, paper: dict) -> dict | None:
    """Повертає 'Мем тижня': з paper.weekly.meme або paper.weekly.content.meme, або дефолтний зі слова дня."""
    weekly = paper.get("weekly") or {}
    wc = weekly.get("content") or {}
    meme = weekly.get("meme") or wc.get("meme")
    if meme and isinstance(meme, dict):
        return meme

    word_info = paper.get("word")
    if word_info and word_info.get("why"):
        return {
            "word": str(word_info.get("word", "")).upper(),
            "pos": "іменник · тренд тижня",
            "count_chip": f"У чаті — {word_info.get('count', 1)} разів",
            "author": "Комʼюніті",
            "definition": word_info.get("why", ""),
            "example": "",
            "context": "Найчастіше вживане ключове слово тижневого циклу.",
        }
    return None


def get_daily_dialogue(day: str, paper: dict) -> dict | None:
    """Повертає 'Діалог дня': з paper.dialogue або paper.content.dialogue, або видобуває найяскравіший діалог дня."""
    content = paper.get("content") or {}
    dlg = paper.get("dialogue") or content.get("dialogue")
    if dlg and isinstance(dlg, dict):
        msgs = dlg.get("messages") or []
        first_s = msgs[0].get("sender") if msgs else ""
        return {
            "topic": dlg.get("topic") or "",
            "time_range": dlg.get("time_range") or "",
            "messages": [
                {
                    "sender": m.get("sender", ""),
                    "time": m.get("time", ""),
                    "text": m.get("text", ""),
                    "is_alt": m.get("is_alt", (m.get("sender") != first_s)),
                }
                for m in msgs
            ],
        }

    try:
        raw = _load(DATA_DIR / f"{day}.json") or paper
        msgs = [
            m
            for m in raw.get("messages", [])
            if m.get("text")
            and not m.get("forwarded")
            and not m["text"].startswith("[")
            and 4 <= len(m["text"]) <= 140
        ]
        for i in range(len(msgs) - 2):
            for k in (4, 3):
                if i + k > len(msgs):
                    continue
                chunk = msgs[i : i + k]
                senders = [m.get("sender") for m in chunk]
                distinct = list(dict.fromkeys(senders))
                if (
                    len(distinct) == 2
                    and senders[0] != senders[1]
                    and senders[0] == senders[2]
                ):
                    t0 = chunk[0].get("time", "")
                    tk = chunk[-1].get("time", "")
                    if t0 and tk and t0[:2] == tk[:2]:
                        first_s = chunk[0].get("sender")
                        return {
                            "topic": f"{distinct[0]} та {distinct[1]}",
                            "time_range": f"{t0} – {tk}",
                            "messages": [
                                {
                                    "sender": m["sender"],
                                    "time": m.get("time", ""),
                                    "text": m["text"],
                                    "is_alt": (m["sender"] != first_s),
                                }
                                for m in chunk
                            ],
                        }
    except Exception:
        pass
    return None


_BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
_ITALIC_RE = re.compile(r"(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)")
# посилання з редактора: [текст](https://…) — лише http(s), інше лишається текстом
_LINK_RE = re.compile(r"\[([^\]\n]+)\]\((https?://[^)\s]+)\)")


def inline_marks(text: str) -> str:
    """Екранований текст + **жирний**, *курсив* і [посилання](url) з редактора (ті ж правила, що й у editor-ui)."""
    html = str(escape(text))
    html = _LINK_RE.sub(r'<a href="\2" target="_blank" rel="noopener">\1</a>', html)
    html = _BOLD_RE.sub(r"<strong>\1</strong>", html)
    return _ITALIC_RE.sub(r"<em>\1</em>", html)


def paragraphs(text: str) -> Markup:
    parts = [p.strip() for p in re.split(r"\n+", text or "") if p.strip()]
    return Markup("".join(f"<p>{inline_marks(p)}</p>" for p in parts))


def inline(text) -> Markup:
    """Один рядок (цитата, «Коротко», анекдот) з **жирним**/*курсивом*."""
    return Markup(inline_marks(" ".join(str(text or "").split("\n"))))


def nomarks(text) -> str:
    """Прибирає позначки ** та * — для уривків і даних, які показує JS як звичайний текст."""
    s = _LINK_RE.sub(r"\1", str(text or ""))
    s = _BOLD_RE.sub(r"\1", s)
    return _ITALIC_RE.sub(r"\1", s)


def strip_tag(text: str) -> str:
    return re.sub(r"^\[[^\]]+\]\s*", "", text or "").strip()


def safe_filename(text: str) -> str:
    """Прибирає символи, недопустимі в іменах файлів (Windows/macOS/Linux)."""
    return re.sub(r'[\\/:*?"<>|]+', "", text or "").strip() or "Газета"


def pick_gallery(data: dict, used: set) -> list[dict]:
    """Фото і гіфки, що не потрапили в статті, рівномірно по всьому дню."""
    media = data["media"]
    candidates, seen = [], set(used)
    for m in data["messages"]:
        mid = m.get("media_id")
        if (
            mid in media
            and mid not in seen
            and not m.get("forwarded")
            and media[mid]["kind"] in ("photo", "gif", "gif_preview")
        ):
            seen.add(mid)
            candidates.append(
                {
                    "media_id": mid,
                    "sender": m["sender"],
                    "time": m["time"],
                    "caption": strip_tag(m["text"]),
                }
            )
    if len(candidates) <= GALLERY_MAX:
        return candidates
    step = len(candidates) / GALLERY_MAX
    return [candidates[int(i * step)] for i in range(GALLERY_MAX)]


def media_summary(counts: dict) -> str:
    parts = []
    photo = counts.get("photo", 0)
    stickers = sum(v for k, v in counts.items() if "sticker" in k)
    gifs = counts.get("gif", 0) + counts.get("gif_preview", 0)
    if photo:
        parts.append(f"{photo} {plural(photo, 'фото', 'фото', 'фото')}")
    if stickers:
        parts.append(f"{stickers} {plural(stickers, 'стікер', 'стікери', 'стікерів')}")
    if gifs:
        parts.append(f"{gifs} {plural(gifs, 'гіфка', 'гіфки', 'гіфок')}")
    return ", ".join(parts)


def main():
    template_spec, argv_rest = _extract_template_arg(sys.argv[1:])
    if "--build-only" in argv_rest:
        BUILT_TEMPLATE.write_text(
            build_template("--no-min" not in argv_rest, template_spec=template_spec),
            encoding="utf-8",
        )
        print(f"Шаблон зібрано -> {BUILT_TEMPLATE}")
        return
    args = [a for a in argv_rest if not a.startswith("--")]
    day = args[0] if args else datetime.now(TZ).strftime("%Y-%m-%d")
    chat_file = DATA_DIR / f"{day}.json"
    paper_file = DATA_DIR / f"{day}.newspaper.json"
    for f, step in ((chat_file, "export.py"), (paper_file, "generate.py")):
        if not f.exists():
            sys.exit(f"Немає файлу {f} — спершу запусти {step} {day}")

    data = json.loads(chat_file.read_text(encoding="utf-8"))
    paper = json.loads(paper_file.read_text(encoding="utf-8"))
    content, stats = paper.get("content"), paper["stats"]
    d = Date.fromisoformat(day)
    if not template_spec and paper.get("template"):
        template_spec = paper["template"]  # шаблон, обраний для цього випуску в редакторі
    issue = issue_number(day, paper)

    # Приховані в редакторі рубрики прибираємо з даних (сам JSON не змінюється)
    section_order, hidden = page_layout(paper)
    if hidden:
        print("Приховано: " + ", ".join(sorted(hidden)))
    if content and hidden:
        content = dict(content)
        for key, field in (("quotes", "quotes"), ("short", "short_news"), ("jokes", "jokes")):
            if key in hidden:
                content[field] = []
        if "hero" in hidden:
            content["hero_of_day"] = None
        if "dialogue" in hidden:
            content["dialogue"] = None
    if "sticker" in hidden and stats.get("top_sticker"):
        stats = {**stats, "top_sticker": None}

    used = set()
    if content:
        # Підпис картки на головній — обрізаний перший абзац тексту (поля «лід» у редакторі більше немає).
        # Старі випуски без тексту лишаються з колишнім lead / subtitle.
        for a in [content.get("headline")] + list(content.get("articles") or []):
            if isinstance(a, dict):
                a["lead"] = extract_lead(a.get("body") or "") or a.get("lead") or a.get("subtitle") or ""

        # Підтримка як нового формату (media_ids / cover_media_id), так і старого архівного (media_id)
        h_ids = content["headline"].get("media_ids") or []
        if not h_ids and content["headline"].get("cover_media_id"):
            h_ids = [content["headline"]["cover_media_id"]]
        elif not h_ids and content["headline"].get("media_id"):
            h_ids = [content["headline"]["media_id"]]
        used |= set(h_ids)
        for a in content.get("articles") or []:
            a_ids = a.get("media_ids") or []
            if not a_ids and a.get("cover_media_id"):
                a_ids = [a["cover_media_id"]]
            elif not a_ids and a.get("media_id"):
                a_ids = [a["media_id"]]
            used |= set(a_ids)
    if stats.get("top_sticker"):
        used.add(stats["top_sticker"]["media_id"])
    used.discard(None)

    # «Обране за тиждень»: новини з попередніх випусків тижня (вибір моделі, див. weekly.build_picks)
    weekly_picks = []
    if is_weekly_day(day) or paper.get("weekly"):
        weekly_picks = (paper.get("weekly") or {}).get("picks")
        if weekly_picks is None:  # випуск згенеровано до появи «Обраного» — беремо головні новини днів
            weekly_picks = get_weekly_picks_fallback(day, paper)
        raw_days: dict = {}
        for wp in weekly_picks:
            for mid in wp.get("media_ids") or []:
                if mid not in data.get("media", {}):
                    if wp["date"] not in raw_days:
                        raw_days[wp["date"]] = _load(DATA_DIR / f"{wp['date']}.json")
                    raw_day = raw_days[wp["date"]]
                    if raw_day and mid in raw_day.get("media", {}):
                        data["media"][mid] = raw_day["media"][mid]
                if mid in data.get("media", {}):
                    used.add(mid)

    gallery = pick_gallery(data, used) if content and "gallery" not in hidden else []

    gallery_range = (
        f"{gallery[0]['time']} – {gallery[-1]['time']}" if len(gallery) > 1 else ""
    )

    all_ids = used | {g["media_id"] for g in gallery}
    has_lottie = any(
        data["media"].get(i, {}).get("kind") == "animated_sticker" for i in all_ids
    )

    # ── Оптимізація медіа ─────────────────────────────────────────────────
    skip_optimize = "--no-optimize" in sys.argv
    if skip_optimize:
        opt_media = data["media"]
        opt_report = None
    else:
        print("Оптимізація медіа…")
        result = optimize_media(data["media"], all_ids)
        opt_media = result["media"]
        opt_report = result["report"]

    # ── Постери для гіфок та відео (галерея та обкладинки новин) ──────────
    posters = make_posters(opt_media, [g["media_id"] for g in gallery] + list(used))
    if posters:
        opt_media = dict(opt_media)
        for mid, uri in posters.items():
            opt_media[mid] = {**opt_media[mid], "poster": uri}
        print(f"Постерів для гіфок: {len(posters)}")

    ensure_media_dimensions(opt_media, all_ids)

    # ── Ігри та тижневі блоки ─────────────────────────────────────────────
    weekly = paper.get("weekly")
    if weekly and weekly.get("stats"):
        ws = weekly["stats"]
        tot = ws.get("total_messages", 0)
        days_list = ws.get("per_day") or []
        days_cnt = len(days_list) or 7
        top_senders = ws.get("top_senders") or []
        top_cnt = top_senders[0]["count"] if top_senders else 0
        top_share = round((top_cnt / tot * 100)) if tot else 0
        avg_day = round(tot / days_cnt) if days_cnt else 0
        busiest = ws.get("busiest_day") or {}
        b_date_str = busiest.get("date")
        b_name = ""
        if b_date_str:
            try:
                b_name = WEEKDAYS[Date.fromisoformat(b_date_str).weekday()]
            except Exception:
                b_name = busiest.get("label", "")

        ws["avg_per_day"] = avg_day
        ws["top_share"] = top_share
        ws["msgs_per_hour"] = round(tot / 168, 1)
        ws["busiest_day_name"] = b_name
    w_quotes = []
    if is_weekly_day(day) or paper.get("weekly"):
        w_quotes, w_senders = collect_weekly_quotes(day, paper)

    games_day = is_games_day(day) and bool(
        paper.get("weekly")
    )  # кросворд і вікторина — лише у тижневому спецвипуску (неділя)
    cw = (content or {}).get("crossword") if games_day else None
    quiz = ((content or {}).get("quiz") or []) if games_day else []
    if games_day and len(quiz) < 3:
        if not w_quotes:
            w_quotes, w_senders = collect_weekly_quotes(day, paper)
        quiz = build_quiz_from_quotes(w_quotes, w_senders, seed=day)

    weekly_quotes = []
    if w_quotes:
        candidates = [q for q in w_quotes if 6 <= len(q.get("text", "")) <= 95]
        seen_senders = set()
        hero_sender = (
            ((weekly or {}).get("content") or {}).get("hero_of_week", {}).get("sender")
        )

        # Спочатку цитата Героя тижня, якщо є
        hero_q = next((q for q in candidates if q.get("sender") == hero_sender), None)
        if hero_q:
            weekly_quotes.append(hero_q)
            seen_senders.add(hero_sender)

        # Потім по одній від інших різних авторів
        for q in candidates:
            if len(weekly_quotes) >= 5:
                break
            s = q.get("sender")
            if s not in seen_senders:
                weekly_quotes.append(q)
                seen_senders.add(s)

        # Добираємо до 5, якщо авторів менше
        for q in candidates:
            if len(weekly_quotes) >= 5:
                break
            if q not in weekly_quotes:
                weekly_quotes.append(q)

    weekly_dialogue = None
    weekly_meme = None
    if is_weekly_day(day) or paper.get("weekly"):
        weekly_meme = get_weekly_meme(day, paper)

    daily_dialogue = None if "dialogue" in hidden else get_daily_dialogue(day, paper)

    # Wordle — у кожному випуску, нове слово щодня. Беремо зі спарсеного випуску, інакше з кешу дня,
    # інакше (без моделі, без запису в кеш) найчастіше слово дня.
    word = None if "wordle" in hidden else (paper.get("word") or cached_word(day))
    if not word and content and "wordle" not in hidden:
        try:
            word = word_of_day(day, None, save=False)
        except Exception as e:  # noqa: BLE001 — гра не критична
            print(f"  Wordle пропущено: {e}")
    word_meta = word_data = word_dict = word_dict_packed = None
    if word:
        word_meta = {
            "id": word.get("id") or word.get("week") or day,
            "len": word["len"],
        }
        word_data = obf({k: word.get(k) for k in ("word", "why", "count")})
        # Що приймається як слово: справжній словник (усі форми) + саме слово тижня.
        # WORDLE_STRICT=1 — лише слова з чату. Без словника гра приймала б будь-які літери.
        real_words = [] if WORDLE_STRICT else load_wordlist(word["len"])
        if real_words:
            pool = set(real_words)
        elif WORDLE_STRICT:
            pool = set(word.get("dictionary") or [])
        else:
            pool = set()
        pool.add(word["word"])
        if len(pool) > 1:
            word_dict = " ".join(sorted(pool))
            if WORDLE_PACKED:
                word_dict_packed = pack_words(pool)
                if word_dict_packed:
                    word_dict = None
                    print(f"  Словник Wordle упаковано: {len(pool)} слів -> {len(word_dict_packed) // 1024} КБ")
        else:
            print(
                "  УВАГА: немає словника data/words/uk_words.txt — Wordle прийматиме будь-які літери"
            )

    hm_mids = content["headline"].get("media_ids") if content else None
    hm_mid = (
        (hm_mids[0] if hm_mids else None)
        or content["headline"].get("cover_media_id")
        or content["headline"].get("media_id")
        if content
        else None
    )
    hm_media = opt_media.get(hm_mid) if hm_mid else None
    hm_is_h = False
    hm_aspect = ""
    if hm_media and hm_media.get("w") and hm_media.get("h"):
        r = hm_media["w"] / hm_media["h"]
        if r >= 1.1:
            hm_is_h = True
            hm_aspect = f"{min(max(r, 4 / 3), 16 / 9):.3f}"

    # ── Для «Цифри дня → Детально»: усі учасники та медіа за типами ─────────
    people = Counter(
        m["sender"] for m in data.get("messages", []) if not m.get("forwarded")
    )
    stats_people = [[name, n] for name, n in people.most_common()]
    mc = stats.get("media_counts") or {}
    stats_media = {
        "photo": mc.get("photo", 0),
        "sticker": sum(v for k, v in mc.items() if "sticker" in k),
        "gif": mc.get("gif", 0) + mc.get("gif_preview", 0),
    }

    # ── Для «Цифри тижня → Детально»: учасники за 7 днів та медіа за типами ─
    week_stats_people = []
    week_stats_media = None
    if weekly or is_weekly_day(day):
        week_people = Counter()
        week_mc = Counter()
        for wd in _days(d):
            w_iso = wd.isoformat()
            if w_iso == day:
                w_data = data
                w_stats = stats
            else:
                w_data = _load(DATA_DIR / f"{w_iso}.json") or {}
                w_paper = _load(DATA_DIR / f"{w_iso}.newspaper.json") or {}
                w_stats = w_paper.get("stats") or {}

            for m in w_data.get("messages", []):
                if not m.get("forwarded") and m.get("sender"):
                    week_people[m["sender"]] += 1

            day_mc = w_stats.get("media_counts")
            if not day_mc and isinstance(w_data.get("media"), dict):
                day_mc = dict(
                    Counter(
                        item.get("kind", "")
                        for item in w_data.get("media", {}).values()
                        if isinstance(item, dict)
                    )
                )

            if isinstance(day_mc, dict):
                for k, v in day_mc.items():
                    if isinstance(v, (int, float)):
                        week_mc[k] += int(v)

        week_stats_people = [[name, n] for name, n in week_people.most_common()]
        week_stats_media = {
            "photo": week_mc.get("photo", 0),
            "sticker": sum(v for k, v in week_mc.items() if "sticker" in k),
            "gif": week_mc.get("gif", 0) + week_mc.get("gif_preview", 0),
        }

    # ── Дані для шаблону, раніше пораховані в Jinja/JS (див. page_data.py) ──
    news = build_news(content, weekly, weekly_picks, opt_media, format_headline_date)
    day_stats = build_day_stats(stats, stats_people, stats_media, d.strftime("%d.%m.%Y"))
    week_stats = build_week_stats(
        weekly,
        week_stats_people,
        week_stats_media,
        format_period((weekly or {}).get("range")),
    )

    env = Environment(
        loader=FileSystemLoader(BASE), autoescape=select_autoescape(["html"])
    )
    env.filters["paragraphs"] = paragraphs
    env.filters["inline"] = inline
    env.filters["nomarks"] = nomarks
    env.globals["plural"] = plural
    env.globals["format_period"] = format_period
    env.globals["format_headline_date"] = format_headline_date
    html = env.from_string(build_template("--no-min" not in sys.argv, template_spec=template_spec)).render(
        name=paper.get("newspaper_name", "Вісник Чату"),
        date_text=ua_date(d),
        date_short=d.strftime("%d.%m.%Y"),
        issue=issue,
        c=content,
        stats=stats,
        media=opt_media,
        gallery=gallery,
        gallery_range=gallery_range,
        media_summary=media_summary(stats.get("media_counts", {})),
        hour_max=max(stats.get("messages_by_hour") or [0]) or 1,
        sender_max=(
            stats["top_senders"][0]["count"] if stats.get("top_senders") else 1
        ),
        has_lottie=has_lottie,
        model=paper.get("model", ""),
        generated_at=paper.get("generated_at", ""),
        day=day,
        weekly=weekly,
        weekly_quotes=weekly_quotes,
        weekly_dialogue=weekly_dialogue,
        weekly_meme=weekly_meme,
        daily_dialogue=daily_dialogue,
        cw_data=obf(cw) if cw else None,
        quiz_data=obf(quiz) if len(quiz) >= 3 else None,
        word_data=word_data,
        word_meta=word_meta,
        word_dict=word_dict,
        word_dict_packed=word_dict_packed,
        fonts_css=Markup(fonts_css()),
        hm_is_h=hm_is_h,
        hm_aspect=hm_aspect,
        is_sunday=(d.weekday() == 6),
        news_items=news["news"],
        week_recap=news["recap"],
        week_picks=news["picks"],
        cover_ids=news["cover_ids"],
        day_stats=day_stats,
        week_stats=week_stats,
        section_order=section_order,
    )

    OUT_DIR.mkdir(exist_ok=True)
    name_part = safe_filename(paper.get("newspaper_name", "Вісник Чату"))
    date_part = d.strftime("%d-%m-%Y")
    if issue is not None:
        out_name = f"Газета {name_part} Випуск №{issue} {date_part}.html"
    else:
        out_name = f"Газета {name_part} {date_part}.html"
    out = OUT_DIR / out_name
    out.write_text(html, encoding="utf-8")
    file_mb = out.stat().st_size / 1024 / 1024
    print(f"Готово -> {out} ({file_mb:.1f} МБ)")

    if opt_report:
        b = opt_report["total_before"] / 1024
        a = opt_report["total_after"] / 1024
        pct = (1 - a / b) * 100 if b > 0 else 0
        print(f"Медіа до:  {b:.0f} КБ")
        print(f"Медіа після: {a:.0f} КБ  (-{pct:.1f}%)")
        print(f"  Фото -> WebP: {opt_report['images_converted']}")
        print(f"  Відео перекодовано: {opt_report['video_reencoded']}")
        print(f"  Відео пропущено (більші): {opt_report['skipped_larger']}")
        print(f"  Дедуплікація зекономила: {opt_report['dedup_saved'] // 1024} КБ")

    if "--pdf" in sys.argv:
        try:
            from make_pdf import make_pdf

            print("Рендер PDF-версії…")
            pdf_theme = "dark" if "--pdf-dark" in sys.argv else "light"
            make_pdf(out, theme=pdf_theme)
        except Exception as e:
            print(f"  Помилка PDF-рендеру: {e}", file=sys.stderr)

    if sys.platform == "win32" and "--no-open" not in sys.argv:
        os.startfile(out)


if __name__ == "__main__":
    main()
