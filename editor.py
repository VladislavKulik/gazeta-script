"""Редактор газети: нативне вікно (pywebview) + міст до скриптів проєкту.

Кладеться в корінь проєкту, поруч із render.py / generate.py / export.py.
    pip install pywebview
    python editor.py              -> останній випуск
    python editor.py 2026-10-03   -> конкретна дата

Інтерфейс — editor-ui/ (React). Відкривається зібраний editor-ui/dist/index.html;
    EDITOR_DEV=1 python editor.py    -> Vite dev server http://localhost:5173 (спершу: cd editor-ui && npm run dev)
                                        PowerShell: $env:EDITOR_DEV=1; python editor.py
    EDITOR_LEGACY=1 python editor.py -> старий редактор src/editor/editor.html

Редактор працює з data/DATE.newspaper.json (його ж читає render.py), тому все, що правиш тут,
потрапляє в газету після «Рендеру». Перед кожним записом і перед генерацією стара версія
копіюється в data/backups/.
"""

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

BASE = Path(__file__).parent
DATA = BASE / "data"
OUT = BASE / "output"
BAK = DATA / "backups"
TEMPLATES = BASE / "templates"
SCHEMA = BASE / "src" / "editor" / "editor.schema.json"
if not SCHEMA.exists():
    SCHEMA = BASE / "editor.schema.json"
PY = sys.executable

try:  # NEWSPAPER_START та інше — з .env, як у render.py
    from dotenv import load_dotenv

    load_dotenv(BASE / ".env")
except ImportError:
    pass

# Налаштування випуску з редактора, які generate.py не знає і перезаписав би
EDITOR_KEYS = ("template", "issue", "layout")


def _get(o, path):
    for k in [p for p in path.split(".") if p]:
        o = o[int(k)] if isinstance(o, list) else o[k]
    return o


def _has(o, path):
    try:
        _get(o, path)
        return True
    except (KeyError, IndexError, TypeError):
        return False


def _fix(paper: dict) -> dict:
    """Те, що render/page_data очікують від новин: id, slug, cover_media_id."""
    c = paper.get("content")
    if not isinstance(c, dict):
        return paper
    h = c.get("headline")
    items = ([("headline", h)] if isinstance(h, dict) else []) + [
        (f"article-{i}", a) for i, a in enumerate(c.get("articles") or [], 1) if isinstance(a, dict)
    ]
    for k, v in c.items():  # порожні пункти («Коротко», анекдоти) не мають потрапити в газету
        if isinstance(v, list) and v and all(isinstance(x, str) for x in v):
            c[k] = [x for x in v if x.strip()]
    seen = set()
    for default_id, a in items:
        a["media_ids"] = [x for x in (a.get("media_ids") or []) if x]
        a["cover_media_id"] = a["media_ids"][0] if a["media_ids"] else None
        a["id"] = a.get("id") or default_id
        slug = a.get("slug") or a["id"]
        while slug in seen:
            slug += "-2"
        a["slug"] = slug
        seen.add(slug)
    return paper


def _obj(x):
    """Перевірка відповіді моделі для окремих блоків. Без неї ollama_json перевіряв відповідь як
    цілу газету (normalize) і відкидав будь-яку статтю — кнопка ✨ ніколи не спрацьовувала."""
    if not isinstance(x, dict):
        raise ValueError("відповідь не є JSON-об'єктом")
    return x


# Блоки, які можна перегенерувати окремо: id блока схеми -> (шлях у випуску, ключ у відповіді, схема, завдання)
BLOCKS = {
    "short": ("content.short_news", "short_news", {"type": "array", "items": {"type": "string"}},
              "3–6 коротких новин одним реченням: сухо, панчево, саркастично, без номерів [id]"),
    "jokes": ("content.jokes", "jokes", {"type": "array", "items": {"type": "string"}},
              "5–8 коротких оригінальних анекдотів (1–3 речення) за мотивами подій дня"),
    "hero": ("content.hero_of_day", "hero_of_day",
             {"type": "object", "properties": {k: {"type": "string"} for k in ("sender", "title", "reason")},
              "required": ["sender", "title", "reason"]},
             "героя (або клоуна) дня: sender — ім'я ТОЧНО як у переписці, title — саркастичне звання, reason — за що"),
    "issue": ("content.tagline", "tagline", {"type": "string"},
              "зухвалий підзаголовок випуску — одне влучне речення"),
}


class Api:
    def __init__(self):
        self._w = None
        self._proc = None
        self._busy = threading.Lock()  # один крок конвеєра за раз (захист від подвійного кліку)
        self._bak_t: dict[str, float] = {}
        self._chat_cache = (None, None)
        self._closing = False
        self.start_date = sys.argv[1] if len(sys.argv) > 1 else None

    # ── дані ──
    def initial(self):
        return self.start_date

    def dates(self):
        ds = sorted({p.name[:10] for p in DATA.glob("????-??-??*.json")}, reverse=True)
        return [
            {"date": d, "paper": (DATA / f"{d}.newspaper.json").exists(), "chat": (DATA / f"{d}.json").exists()}
            for d in ds
        ]

    def templates(self):
        """Доступні шаблони газети: стандартний + файли/підпапки з templates/."""
        items = [{"id": "", "name": "Стандартний", "desc": "Основний шаблон (src/ або template.html)"}]
        if TEMPLATES.is_dir():
            for p in sorted(TEMPLATES.iterdir(), key=lambda x: x.name.lower()):
                if p.is_file() and p.suffix.lower() == ".html":
                    items.append({"id": p.name, "name": p.stem, "desc": p.name})
                elif p.is_dir() and (p / "template.html").is_file():
                    items.append({"id": p.name, "name": p.name, "desc": f"{p.name}/template.html"})
        return items

    def issue_info(self, date):
        """Автоматичний номер випуску (як у render.py) — щоб редактор показав його поруч із ручним."""
        start = os.getenv("NEWSPAPER_START", "").strip()
        auto = None
        if start:
            try:
                from datetime import date as _D

                n = (_D.fromisoformat(date) - _D.fromisoformat(start)).days + 1
                auto = n if n >= 1 else None
            except ValueError:
                pass
        return {"auto": auto, "start": start}

    def schema(self):
        if SCHEMA.exists():
            return json.loads(SCHEMA.read_text("utf-8"))
        return {"blocks": []}

    def load(self, date):
        f = DATA / f"{date}.newspaper.json"
        if not f.exists():
            return None
        return json.loads(f.read_text("utf-8"))

    def save(self, date, paper):
        f = DATA / f"{date}.newspaper.json"
        text = json.dumps(_fix(paper), ensure_ascii=False, indent=2)
        if f.exists() and f.read_text("utf-8") == text:
            return {"ok": True, "same": True}
        self._backup(date)
        f.write_text(text, encoding="utf-8")
        return {"ok": True}

    def _backup(self, date, force=False):
        """Копія перед записом. Не частіше за раз на 2 хв — але окремо для кожної дати,
        інакше після перемикання випуску його стара версія не зберігалася."""
        f = DATA / f"{date}.newspaper.json"
        last = self._bak_t.get(date, 0)
        if f.exists() and (force or time.time() - last > 120):
            self._bak_t[date] = time.time()
            BAK.mkdir(exist_ok=True)
            (BAK / f"{date}.newspaper.{time.strftime('%Y%m%d-%H%M%S')}.json").write_bytes(f.read_bytes())

    def backups(self, date):
        """Збережені версії випуску, найновіші першими."""
        out = []
        for p in sorted(BAK.glob(f"{date}.newspaper.*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
            try:
                c = (json.loads(p.read_text("utf-8")).get("content") or {})
                title = ((c.get("headline") or {}).get("title")) or "—"
                n = len(c.get("articles") or [])
            except Exception:  # noqa: BLE001
                title, n = "(пошкоджений файл)", 0
            out.append({"name": p.name, "time": time.strftime("%d.%m %H:%M:%S", time.localtime(p.stat().st_mtime)),
                        "title": title, "articles": n, "kb": round(p.stat().st_size / 1024)})
        return out

    def restore(self, date, name):
        """Повертає випуск до збереженої версії (поточну спершу копіює в backups)."""
        src = BAK / name
        if not (src.is_file() and src.name.startswith(f"{date}.newspaper.") and src.parent == BAK):
            return {"error": "Немає такої версії"}
        self._backup(date, force=True)
        (DATA / f"{date}.newspaper.json").write_bytes(src.read_bytes())
        return {"ok": True}

    def _chat(self, date):
        if self._chat_cache[0] != date:
            self._chat_cache = (date, json.loads((DATA / f"{date}.json").read_text("utf-8")))
        return self._chat_cache[1]

    def messages(self, date):
        """Усі повідомлення доби (для вибору цитат, реплік, ілюстрацій)."""
        if not (DATA / f"{date}.json").exists():
            return []
        import generate as g

        d = self._chat(date)
        media = d.get("media", {})
        people = g.people_of(d["messages"])
        replies: dict[int, int] = {}
        for m in d["messages"]:
            if m.get("reply_to"):
                replies[m["reply_to"]] = replies.get(m["reply_to"], 0) + 1
        out = []
        for m in d["messages"]:
            k = m.get("media_id") if m.get("media_id") in media else None
            out.append({
                "id": m["id"], "time": m["time"], "sender": m["sender"], "text": m["text"],
                "media_id": k, "kind": media[k]["kind"] if k else None,
                "desc": media[k].get("description") if k else None,  # що «побачила» модель на картинці
                "replies": replies.get(m["id"], 0),
                # «пересл.» лише для постів із пабліків; переслане від людини — звичайне повідомлення з медіа
                "fwd": (m.get("fwd_source") or "?") if g.is_channel_fwd(m, people) else None, "reply": m.get("reply_to"),
            })
        return out

    def new_issue(self, date):
        """Порожній випуск за датою. Потрібен експорт чату (з нього рахується статистика)."""
        f = DATA / f"{date}.newspaper.json"
        if f.exists():
            return {"ok": True}
        if not (DATA / f"{date}.json").exists():
            return {"need_export": True}
        try:
            import generate as g

            paper = {
                "date": date, "newspaper_name": g.NEWSPAPER_NAME, "model": "",
                "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "stats": g.compute_stats(self._chat(date)),
                "content": {
                    "tagline": "",
                    "headline": {"id": "headline", "slug": "headline", "rubric": "Головне", "title": "Заголовок",
                                 "subtitle": "", "lead": "", "body": "", "media_ids": [], "cover_media_id": None},
                    "articles": [], "quotes": [], "short_news": [],
                    "hero_of_day": {"sender": "", "title": "", "reason": ""}, "jokes": [],
                },
            }
            f.write_text(json.dumps(paper, ensure_ascii=False, indent=2), encoding="utf-8")
            return {"ok": True}
        except Exception as e:  # noqa: BLE001
            return {"error": f"{type(e).__name__}: {e}"}

    def media_get(self, date, mid):
        m = self._chat(date)["media"].get(mid)
        return m and {"kind": m["kind"], "data": m.get("data"), "emoji": m.get("emoji"), "desc": m.get("description")}

    def _built(self, date):
        """Найновіший зібраний HTML-файл цього випуску (або None)."""
        y, mo, dd = date.split("-")
        files = sorted(OUT.glob(f"*{dd}-{mo}-{y}*.html"), key=lambda p: p.stat().st_mtime)
        return files[-1] if files else None

    def preview(self, date):
        """Найновіший зібраний HTML цього випуску."""
        f = self._built(date)
        return f.read_text("utf-8") if f else None

    def open_paper(self, date):
        """Відкриває зібрану газету в системному браузері. window.open з вікна pywebview не працює,
        а blob-сторінка ще й не бачила б файлів поруч, тож відкриваємо сам файл."""
        f = self._built(date)
        if not f:
            return {"error": "Газету ще не зібрано — натисніть «Зібрати»"}
        try:
            if sys.platform == "win32":
                os.startfile(f)  # noqa: S606 — браузер за замовчуванням для .html
            else:
                import webbrowser

                webbrowser.open(f.resolve().as_uri())
        except OSError as e:
            return {"error": f"Не вдалося відкрити: {e}"}
        return {"ok": True, "file": f.name}

    # ── кроки конвеєра ──
    def run(self, step, date, quick=False, template=""):
        if not self._busy.acquire(blocking=False):
            return {"error": "Інший крок ще виконується"}
        render_cmd = [PY, "-u", "render.py", date, "--no-open"] + (["--no-pdf", "--no-optimize"] if quick else [])
        if template:
            render_cmd += ["--template", template]
        cmds = {
            "export": [PY, "-u", "export.py", date],
            "generate": [PY, "-u", "generate.py", date],
            "render": render_cmd,
        }
        if step not in cmds:
            self._busy.release()
            return {"error": f"Невідомий крок: {step}"}
        after = None
        try:
            if step == "generate":
                self._backup(date, force=True)  # generate.py перезаписує весь файл
                f = DATA / f"{date}.newspaper.json"
                old = json.loads(f.read_text("utf-8")) if f.exists() else {}
                keep = {k: old[k] for k in EDITOR_KEYS if k in old}
                if keep:
                    after = lambda: self._restore_keys(date, keep)  # noqa: E731
            threading.Thread(target=self._pump, args=(step, cmds[step], after), daemon=True).start()
        except Exception as e:  # noqa: BLE001
            self._busy.release()
            return {"error": f"{type(e).__name__}: {e}"}
        return {"ok": True}

    def _restore_keys(self, date, keep):
        """Повертає шаблон / номер / розділи випуску після generate.py."""
        f = DATA / f"{date}.newspaper.json"
        if not f.exists():
            return
        paper = json.loads(f.read_text("utf-8"))
        paper.update(keep)
        f.write_text(json.dumps(paper, ensure_ascii=False, indent=2), "utf-8")
        self._js("EDITOR.log", "Налаштування випуску (шаблон, номер, розділи) збережено після генерації")

    def _pump(self, step, cmd, after=None):
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        try:
            p = subprocess.Popen(
                cmd, cwd=BASE, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", env=env,
            )
            self._proc = p
            for line in p.stdout:
                self._js("EDITOR.log", line.rstrip())
            rc = p.wait()
            if rc == 0 and after:
                after()
        except Exception as e:  # noqa: BLE001
            self._js("EDITOR.log", f"Помилка запуску: {e}")
            rc = -1
        finally:
            self._chat_cache = (None, None)
            self._busy.release()
        self._js("EDITOR.done", step, rc)

    def _on_closing(self):
        """Закриття вікна: спершу дописуємо правки, що ще чекають автозбереження в редакторі (дебаунс у JS).

        Обробник closing виконується в GUI-потоці, а evaluate_js на Windows (EdgeChromium) чекає відповіді
        саме від GUI-потоку — виклик звідси вішав вікно («Не відповідає»). Тому закриття скасовуємо,
        забираємо правки у фоновому потоці й закриваємо вікно вже звідти (window.destroy)."""
        if self._closing:
            return True  # другий прихід — від destroy(): закриваємо
        self._closing = True
        threading.Thread(target=self._save_then_close, daemon=True).start()
        return False

    def _save_then_close(self):
        box = {}

        def ask():
            try:
                box["r"] = self._w.evaluate_js("window.EDITOR && window.EDITOR.pending ? window.EDITOR.pending() : null")
            except Exception as e:  # noqa: BLE001 — сторінка не відповіла: закриваємо як є
                print(f"Не вдалося забрати незбережені правки: {e}")

        t = threading.Thread(target=ask, daemon=True)
        t.start()
        t.join(3)  # завислу сторінку не чекаємо довше за 3 с
        res = box.get("r")
        if isinstance(res, dict) and res.get("date") and isinstance(res.get("paper"), dict):
            try:
                self.save(res["date"], res["paper"])
            except Exception as e:  # noqa: BLE001
                print(f"Не вдалося зберегти випуск перед закриттям: {e}")
        try:
            self._w.destroy()
        except Exception:  # noqa: BLE001
            os._exit(0)

    def _js(self, fn, *args):
        self._w.evaluate_js(f"{fn}({','.join(json.dumps(a, ensure_ascii=False) for a in args)})")

    # ── перегенерація однієї новини ──
    def regen(self, date, path, hint=""):
        """Просить модель переписати ОДНУ новину (path: content.headline | content.articles.N).
        Нічого не записує: повертає старе й нове, редактор сам вирішує, що прийняти."""
        try:
            import generate as g

            data, paper = self._chat(date), self.load(date)
            node = _get(paper, path)
            head = path.endswith("headline")
            msgs = data["messages"]
            disc = g.discussions(msgs)
            # той самий формат, що й при генерації: описи фото + хто кому відповів
            lines = g.transcript_lines(msgs, disc, g.media_desc_of(data))
            # якщо день задовгий — беремо вікно навколо фото цієї новини, а не обрізаємо посеред рядка
            mids = set(node.get("media_ids") or [])
            focus = [i for i, m in enumerate(msgs) if m.get("media_id") in mids]
            transcript, cut = g.fit_lines(lines, g.CHUNK_CHARS, focus)
            if cut:
                transcript = "(Показано лише частину переписки за день — найближчу до цієї новини.)\n" + transcript
            name = paper.get("newspaper_name", g.NEWSPAPER_NAME)
            rules = g.make_system_prompt(name, date, False).split("Відповідай ЛИШЕ")[0]
            shape = (
                '{"title":"","subtitle":"","body":"","illustration_message_ids":[]}'
                if head
                else '{"rubric":"","title":"","lead":"","body":"","illustration_message_ids":[]}'
            )
            system = (
                rules + f"\nЗАВДАННЯ: перепиши ЛИШЕ {'головну новину' if head else 'одну статтю'} випуску. "
                f"Відповідай ЛИШЕ одним JSON-об'єктом: {shape}"
            )
            user = (
                f"Поточна версія:\n{json.dumps(node, ensure_ascii=False)}\n\n"
                f"Побажання редактора: {hint or 'немає, зроби краще'}\n\nПереписка:\n{transcript}"
            )
            raw = g.ollama_json(
                system, user, g.make_schema(False)["properties"]["headline"] if head else g.ARTICLE, post=_obj
            )
            dummy = {"title": "_", "illustration_message_ids": []}
            if head:
                tmp = {"headline": g.normalize({"headline": raw})["headline"], "articles": [], "quotes": []}
            else:
                art = g.normalize({"headline": dummy, "articles": [raw]})["articles"][0]
                tmp = {"headline": dummy, "articles": [art], "quotes": []}
            out = g.resolve(tmp, data)
            new = out["headline"] if head else out["articles"][0]
            skip = {"id", "slug", "rubric"} if head else {"id", "slug"}
            return {"old": node, "new": {k: v for k, v in new.items() if k not in skip}}
        except Exception as e:  # noqa: BLE001
            return {"error": f"{type(e).__name__}: {e}"}


    # ── спільне для запитів до моделі з редактора ──
    def _prompt_base(self, g, date, paper, focus_ids=None, only_ids=None):
        """(правила редакції, переписка). only_ids — лише ці повідомлення (+ ті, на які вони відповідають)."""
        data = self._chat(date)
        msgs = data["messages"]
        if only_ids:
            want = set(only_ids)
            by_id = {m["id"]: m for m in msgs}
            want |= {by_id[i]["reply_to"] for i in list(want) if i in by_id and by_id[i].get("reply_to") in by_id}
            msgs = [m for m in msgs if m["id"] in want]
        lines = g.transcript_lines(msgs, g.discussions(msgs), g.media_desc_of(data))
        focus = [i for i, m in enumerate(msgs) if m["id"] in set(focus_ids or [])]
        transcript, cut = g.fit_lines(lines, g.CHUNK_CHARS, focus)
        if cut:
            transcript = "(Показано лише частину переписки за день.)\n" + transcript
        name = paper.get("newspaper_name", g.NEWSPAPER_NAME)
        rules = g.make_system_prompt(name, date, False).split("Відповідай ЛИШЕ")[0]
        return rules, transcript

    @staticmethod
    def _issue_summary(paper):
        c = paper.get("content") or {}
        news = ([c["headline"]] if isinstance(c.get("headline"), dict) else []) + (c.get("articles") or [])
        return "\n".join(f"- {a.get('title', '')}: {a.get('lead') or a.get('subtitle') or ''}" for a in news if isinstance(a, dict))

    # ── перевірка випуску ──
    def check(self, date, paper=None):
        """Список зауважень до випуску (paper — поточний стан у редакторі, ще не збережений)."""
        try:
            import checks

            chat = self._chat(date) if (DATA / f"{date}.json").exists() else None
            return checks.check(paper or self.load(date) or {}, chat)
        except Exception as e:  # noqa: BLE001
            return [{"level": "error", "block": None, "item": None, "text": f"Перевірка не вдалася: {type(e).__name__}: {e}"}]

    # ── перегенерація блока: «Коротко», «Анекдоти», «Герой дня», підзаголовок ──
    def regen_block(self, date, block, hint="", paper=None):
        try:
            import generate as g

            path, key, schema, task = BLOCKS[block]
            paper = paper or self.load(date)
            rules, transcript = self._prompt_base(g, date, paper)
            system = (
                rules + f"\nЗАВДАННЯ: напиши для випуску ЛИШЕ {task}. "
                f'Відповідай ЛИШЕ одним JSON-об\'єктом виду {{"{key}": ...}}.'
            )
            old = _get(paper, path) if _has(paper, path) else None
            user = (
                f"Теми випуску (щоб не повторюватись і триматися тих самих подій):\n{self._issue_summary(paper)}\n\n"
                f"Поточна версія блока:\n{json.dumps(old, ensure_ascii=False)}\n\n"
                f"Побажання редактора: {hint or 'немає, зроби краще'}\n\nПереписка:\n{transcript}"
            )
            wrap = {"type": "object", "properties": {key: schema}, "required": [key]}
            raw = g.ollama_json(system, user, wrap, post=_obj).get(key)
            if schema["type"] == "array":
                if isinstance(raw, str):
                    raw = [x for x in raw.split("\n") if x.strip()]
                new = [g.as_text(x) for x in (raw or []) if g.as_text(x)]
            elif schema["type"] == "object":
                raw = raw if isinstance(raw, dict) else {}
                new = {k: g.as_text(raw.get(k)) for k in ("sender", "title", "reason")}
            else:
                new = g.as_text(raw)
            if not new:
                return {"error": "Модель повернула порожній блок — спробуй ще раз або зміни побажання."}
            return {"old": old, "new": new, "path": path}
        except Exception as e:  # noqa: BLE001
            return {"error": f"{type(e).__name__}: {e}"}

    # ── нова стаття з вибраного фрагмента чату ──
    def article_from(self, date, ids, hint="", paper=None):
        """Модель пише одну статтю ЛИШЕ з повідомлень між першим і останнім вибраним (включно)."""
        try:
            import generate as g

            ids = sorted(int(i) for i in ids or [])
            if not ids:
                return {"error": "Не вибрано жодного повідомлення"}
            paper = paper or self.load(date)
            span = [m["id"] for m in self._chat(date)["messages"] if ids[0] <= m["id"] <= ids[-1]]
            rules, transcript = self._prompt_base(g, date, paper, focus_ids=ids, only_ids=span)
            system = (
                rules + "\nЗАВДАННЯ: напиши ОДНУ статтю ЛИШЕ про цей фрагмент переписки. Не додавай подій, людей і реплік, "
                "яких тут немає. Ілюстрації бери лише з цього фрагмента. "
                'Відповідай ЛИШЕ одним JSON-об\'єктом: {"rubric":"","title":"","lead":"","body":"","illustration_message_ids":[]}'
            )
            user = (
                f"Уже є в випуску (не повторюй ці теми):\n{self._issue_summary(paper)}\n\n"
                f"Побажання редактора: {hint or 'немає'}\n\nФрагмент переписки:\n{transcript}"
            )
            raw = g.ollama_json(system, user, g.ARTICLE, post=_obj)
            dummy = {"title": "_", "illustration_message_ids": []}
            art = g.normalize({"headline": dummy, "articles": [raw]})["articles"][0]
            art = g.resolve({"headline": dummy, "articles": [art], "quotes": []}, self._chat(date))["articles"][0]
            art["id"] = art["slug"] = f"article-{int(time.time()) % 100000}"
            art["slug"] = g.make_slug(art.get("title") or "") or art["id"]
            return {"article": art}
        except Exception as e:  # noqa: BLE001
            return {"error": f"{type(e).__name__}: {e}"}


UI_DIST = BASE / "editor-ui" / "dist" / "index.html"  # новий редактор (React), збирається: cd editor-ui && npm run build
UI_DEV_URL = "http://localhost:5173/?pywebview=1"  # EDITOR_DEV=1: Vite dev server із HMR (cd editor-ui && npm run dev)


def _editor_url():
    """EDITOR_DEV=1 → Vite dev server; інакше зібраний editor-ui/dist; якщо його немає
    (або EDITOR_LEGACY=1) — старий редактор src/editor/editor.html."""
    if os.getenv("EDITOR_DEV") == "1":
        return UI_DEV_URL
    if UI_DIST.exists() and os.getenv("EDITOR_LEGACY") != "1":
        return str(UI_DIST)
    if not UI_DIST.exists():
        print("editor-ui/dist не знайдено — відкриваю старий редактор. Зібрати новий: cd editor-ui && npm install && npm run build")
    html_path = BASE / "src" / "editor" / "editor.html"
    return str(html_path if html_path.exists() else BASE / "editor.html")


def main():
    try:
        import webview
    except ImportError:
        sys.exit("Потрібен pywebview:  pip install pywebview")
    api = Api()
    api._w = webview.create_window(
        "Редактор газети", _editor_url(), js_api=api, width=1560, height=940, min_size=(1100, 700)
    )
    api._w.events.closing += api._on_closing
    # http_server: ES-модулі Vite не вантажаться з file:// — pywebview роздає dist/ своїм локальним сервером
    webview.start(http_server=True)


if __name__ == "__main__":
    main()
