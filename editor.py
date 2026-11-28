"""Редактор газети: нативне вікно (pywebview) + міст до скриптів проєкту.

Кладеться в корінь проєкту, поруч із render.py / generate.py / export.py.
    pip install pywebview
    python editor.py              -> останній випуск
    python editor.py 2026-10-03   -> конкретна дата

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
SCHEMA = BASE / "src" / "editor" / "editor.schema.json"
if not SCHEMA.exists():
    SCHEMA = BASE / "editor.schema.json"
PY = sys.executable


def _get(o, path):
    for k in [p for p in path.split(".") if p]:
        o = o[int(k)] if isinstance(o, list) else o[k]
    return o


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


class Api:
    def __init__(self):
        self._w = None
        self._proc = None
        self._chat_cache = (None, None)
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

    def _backup(self, date):
        f = DATA / f"{date}.newspaper.json"
        if f.exists() and time.time() - getattr(self, "_bak_t", 0) > 120:  # автозбереження: не частіше за раз на 2 хв
            self._bak_t = time.time()
            BAK.mkdir(exist_ok=True)
            (BAK / f"{date}.newspaper.{time.strftime('%H%M%S')}.json").write_bytes(f.read_bytes())

    def _chat(self, date):
        if self._chat_cache[0] != date:
            self._chat_cache = (date, json.loads((DATA / f"{date}.json").read_text("utf-8")))
        return self._chat_cache[1]

    def messages(self, date):
        """Усі повідомлення доби (для вибору цитат, реплік, ілюстрацій)."""
        if not (DATA / f"{date}.json").exists():
            return []
        d = self._chat(date)
        media = d.get("media", {})
        out = []
        for m in d["messages"]:
            k = m.get("media_id") if m.get("media_id") in media else None
            out.append({
                "id": m["id"], "time": m["time"], "sender": m["sender"], "text": m["text"],
                "media_id": k, "kind": media[k]["kind"] if k else None,
                "fwd": (m.get("fwd_source") or "?") if m.get("forwarded") else None, "reply": m.get("reply_to"),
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
        return m and {"kind": m["kind"], "data": m.get("data"), "emoji": m.get("emoji")}

    def preview(self, date):
        """Найновіший зібраний HTML цього випуску."""
        y, mo, dd = date.split("-")
        files = sorted(OUT.glob(f"*{dd}-{mo}-{y}*.html"), key=lambda p: p.stat().st_mtime)
        return files[-1].read_text("utf-8") if files else None

    # ── кроки конвеєра ──
    def run(self, step, date, quick=False):
        if self._proc and self._proc.poll() is None:
            return {"error": "Інший крок ще виконується"}
        cmds = {
            "export": [PY, "-u", "export.py", date],
            "generate": [PY, "-u", "generate.py", date],
            "render": [PY, "-u", "render.py", date, "--no-open"] + (["--no-pdf", "--no-optimize"] if quick else []),
        }
        if step == "generate":
            self._bak_t = 0
            self._backup(date)  # generate.py перезаписує весь файл
        threading.Thread(target=self._pump, args=(step, cmds[step]), daemon=True).start()
        return {"ok": True}

    def _pump(self, step, cmd):
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        try:
            p = subprocess.Popen(
                cmd, cwd=BASE, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", env=env,
            )
            self._proc = p
            for line in p.stdout:
                self._js("EDITOR.log", line.rstrip())
            self._js("EDITOR.done", step, p.wait())
        except Exception as e:  # noqa: BLE001
            self._js("EDITOR.log", f"Помилка запуску: {e}")
            self._js("EDITOR.done", step, -1)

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
            transcript = "\n".join(g.fmt_line(m, disc, None) for m in msgs)[: g.CHUNK_CHARS]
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
            raw = g.ollama_json(system, user, g.make_schema(False)["properties"]["headline"] if head else g.ARTICLE)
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


def main():
    try:
        import webview
    except ImportError:
        sys.exit("Потрібен pywebview:  pip install pywebview")
    html_path = BASE / "src" / "editor" / "editor.html"
    if not html_path.exists():
        html_path = BASE / "editor.html"
    api = Api()
    api._w = webview.create_window(
        "Редактор газети", str(html_path), js_api=api, width=1560, height=940, min_size=(1100, 700)
    )
    webview.start()


if __name__ == "__main__":
    main()
