"""Редактор годовых итогов: нативное окно (pywebview) + запуск шагов пайплайна.

Работает полностью независимо от ежедневного редактора (editor.py) и не меняет его файлы.
Данные хранятся в отдельной папке yearly_data/<YYYY>/, а итоговый экспорт для монтажа —
в output/year_<YYYY>_montage/.

Запуск:
    python yearly/yearly_editor.py          -> текущий год
    python yearly/yearly_editor.py 2026     -> конкретный год
"""

import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

SCRIPT_DIR = Path(__file__).resolve().parent
BASE = SCRIPT_DIR.parent
if str(BASE) not in sys.path:
    sys.path.insert(0, str(BASE))
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import generate as g
import yearly_analyze as ya
import yearly_pack as yp

YEARLY_DATA = BASE / "yearly_data"
OUT = BASE / "output"
PY = sys.executable

MONTH_NAMES_UK = [
    "Січень",
    "Лютий",
    "Березень",
    "Квітень",
    "Травень",
    "Червень",
    "Липень",
    "Серпень",
    "Вересень",
    "Жовтень",
    "Листопад",
    "Грудень",
]

MONTH_SLUGS = [
    "01_january",
    "02_february",
    "03_march",
    "04_april",
    "05_may",
    "06_june",
    "07_july",
    "08_august",
    "09_september",
    "10_october",
    "11_november",
    "12_december",
]


class _MediaHandler(BaseHTTPRequestHandler):
    """Отдаёт скачанные медиафайлы из yearly_data/<Y>/media/ с поддержкой Range-запросов."""

    def log_message(self, format, *args):  # noqa: A002
        return

    def do_GET(self):
        parts = [unquote(p) for p in self.path.split("?", 1)[0].strip("/").split("/") if p]
        if len(parts) != 3:
            self.send_error(404)
            return
        year_s, event_id, filename = parts
        if not year_s.isdigit() or ".." in event_id or ".." in filename:
            self.send_error(403)
            return

        media_root = (YEARLY_DATA / year_s / "media").resolve()
        target = (media_root / event_id / filename).resolve()
        if not str(target).startswith(str(media_root)) or not target.is_file():
            self.send_error(404)
            return

        size = target.stat().st_size
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        range_hdr = self.headers.get("Range")

        start, end = 0, size - 1
        status = 200
        if range_hdr and range_hdr.startswith("bytes="):
            spec = range_hdr[6:].split(",")[0].strip()
            if "-" in spec:
                a, b = spec.split("-", 1)
                if a:
                    start = int(a)
                    end = int(b) if b else size - 1
                elif b:
                    start = max(0, size - int(b))
                    end = size - 1
                start = max(0, min(start, size - 1))
                end = max(start, min(end, size - 1))
                status = 206

        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()

        with target.open("rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                remaining -= len(chunk)


def _start_media_server() -> tuple[ThreadingHTTPServer, int]:
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _MediaHandler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


def _safe_slug(text: str) -> str:
    slug = g.make_slug(text or "event", max_words=5)
    return re.sub(r"[^a-z0-9_-]", "", slug) or "event"


def _open_in_explorer(path: Path):
    path.mkdir(parents=True, exist_ok=True)
    if sys.platform.startswith("win"):
        os.startfile(str(path))  # noqa: S606
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path)])


class Api:
    def __init__(self, media_port: int):
        self._w = None
        self._proc = None
        self._media_port = media_port
        self._msg_count_cache: dict[str, tuple[float, int]] = {}
        self._bak_t: dict[str, float] = {}
        self.start_year = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else datetime.now(g.TZ).year

    def initial(self):
        return {
            "year": self.start_year,
            "media_base": f"http://127.0.0.1:{self._media_port}",
            "months": MONTH_NAMES_UK,
        }

    def years(self):
        found = set()
        if YEARLY_DATA.exists():
            for p in YEARLY_DATA.iterdir():
                if p.is_dir() and p.name.isdigit():
                    found.add(int(p.name))
        found.add(self.start_year)
        found.add(datetime.now(g.TZ).year)
        return sorted(found, reverse=True)

    def _raw_msg_count(self, msg_path: Path) -> int:
        if not msg_path.exists():
            return 0
        mtime = msg_path.stat().st_mtime
        key = str(msg_path)
        cached = self._msg_count_cache.get(key)
        if cached and cached[0] == mtime:
            return cached[1]
        try:
            data = json.loads(msg_path.read_text(encoding="utf-8"))
            cnt = len(data.get("messages") or [])
        except Exception:
            cnt = 0
        self._msg_count_cache[key] = (mtime, cnt)
        return cnt

    def _event_media_count(self, year: int, event_id: str) -> int:
        mdir = yp.media_dir(year, event_id)
        if not mdir.exists():
            return 0
        return sum(1 for f in mdir.iterdir() if f.is_file())

    def months_status(self, year: int):
        ydir = YEARLY_DATA / str(year)
        out = []
        for m in range(1, 13):
            ym = f"{year:04d}-{m:02d}"
            raw_path = ydir / f"{ym}.json"
            ev_path = ydir / f"{ym}.events.json"
            msg_count = self._raw_msg_count(raw_path)
            analyzed = ev_path.exists()
            ev_count = sel_count = packed_count = media_files = 0
            if analyzed:
                try:
                    ev_data = json.loads(ev_path.read_text(encoding="utf-8"))
                    evs = ev_data.get("events") or []
                    ev_count = len(evs)
                    sel_count = sum(1 for e in evs if e.get("selected"))
                    for e in evs:
                        eid = e.get("id", "")
                        if eid and yp.pack_path(year, eid).exists():
                            packed_count += 1
                        if eid:
                            media_files += self._event_media_count(year, eid)
                except Exception:
                    pass
            out.append(
                {
                    "month": m,
                    "ym": ym,
                    "name": MONTH_NAMES_UK[m - 1],
                    "exported": raw_path.exists(),
                    "msg_count": msg_count,
                    "analyzed": analyzed,
                    "event_count": ev_count,
                    "selected_count": sel_count,
                    "packed_count": packed_count,
                    "media_files": media_files,
                }
            )
        return out

    def load_month(self, year: int, month: int):
        ym = f"{year:04d}-{month:02d}"
        ydir = YEARLY_DATA / str(year)
        raw_path = ydir / f"{ym}.json"
        ev_path = ydir / f"{ym}.events.json"

        meta = {
            "ym": ym,
            "exported": raw_path.exists(),
            "msg_count": self._raw_msg_count(raw_path),
            "analyzed": ev_path.exists(),
        }
        if not ev_path.exists():
            return {"meta": meta, "data": None}

        data = json.loads(ev_path.read_text(encoding="utf-8"))
        for ev in data.get("events") or []:
            eid = ev.get("id", "")
            ev["packed"] = bool(eid and yp.pack_path(year, eid).exists())
            ev["media_count"] = self._event_media_count(year, eid) if eid else 0
        return {"meta": meta, "data": data}

    def _backup(self, year: int, ym: str):
        ev_path = YEARLY_DATA / str(year) / f"{ym}.events.json"
        if ev_path.exists() and time.time() - self._bak_t.get(ym, 0) > 120:
            self._bak_t[ym] = time.time()
            bak_dir = YEARLY_DATA / str(year) / "backups"
            bak_dir.mkdir(parents=True, exist_ok=True)
            (bak_dir / f"{ym}.events.{time.strftime('%Y%m%d_%H%M%S')}.json").write_bytes(ev_path.read_bytes())

    def save_month(self, year: int, month: int, data: dict):
        ym = f"{year:04d}-{month:02d}"
        ydir = YEARLY_DATA / str(year)
        ydir.mkdir(parents=True, exist_ok=True)
        ev_path = ydir / f"{ym}.events.json"

        cleaned_events = []
        seen_ids = set()
        for idx, ev in enumerate(data.get("events") or [], 1):
            eid = str(ev.get("id") or f"{ym}_evt_{idx:02d}").strip()
            while eid in seen_ids:
                eid += "_2"
            seen_ids.add(eid)
            cleaned_events.append(
                {
                    "id": eid,
                    "selected": bool(ev.get("selected", True)),
                    "title": str(ev.get("title") or "").strip(),
                    "summary": str(ev.get("summary") or "").strip(),
                    "date_range": str(ev.get("date_range") or "").strip(),
                    "participants": [str(x).strip() for x in (ev.get("participants") or []) if str(x).strip()],
                    "message_ids": [int(x) for x in (ev.get("message_ids") or []) if str(x).isdigit()],
                    "packed": bool(yp.pack_path(year, eid).exists()),
                }
            )

        out_obj = {
            "year": year,
            "month": ym,
            "model": data.get("model") or g.MODEL,
            "analyzed_at": data.get("analyzed_at") or datetime.now(g.TZ).isoformat(timespec="seconds"),
            "events": cleaned_events,
        }
        text = json.dumps(out_obj, ensure_ascii=False, indent=2)
        if ev_path.exists() and ev_path.read_text(encoding="utf-8") == text:
            return {"ok": True, "same": True}
        self._backup(year, ym)
        ev_path.write_text(text, encoding="utf-8")
        return {"ok": True}

    def load_pack(self, year: int, month: int, event_id: str):
        ym = f"{year:04d}-{month:02d}"
        ev_path = YEARLY_DATA / str(year) / f"{ym}.events.json"
        if not ev_path.exists():
            return {"error": f"Не знайдено {ev_path.name}"}
        ev_data = json.loads(ev_path.read_text(encoding="utf-8"))
        event = next((e for e in (ev_data.get("events") or []) if e.get("id") == event_id), None)
        if not event:
            return {"error": f"Подію {event_id} не знайдено"}

        pack = yp.ensure_event_pack(year, ym, event)
        if pack is None:
            return {"error": f"Немає вивантаженого місяця {ym}.json для збирання контексту"}

        mdir = yp.media_dir(year, event_id)
        for pm in pack.get("messages") or []:
            mf = pm.get("media_file")
            if mf and (mdir / mf).exists():
                pm["media_url"] = f"http://127.0.0.1:{self._media_port}/{year}/{event_id}/{mf}"
            else:
                pm["media_url"] = None

        return {
            "ok": True,
            "pack": pack,
            "media_dir": str(mdir),
            "media_exists": mdir.exists() and any(mdir.iterdir()),
        }

    def open_media_dir(self, year: int, event_id: str):
        mdir = yp.media_dir(year, event_id)
        _open_in_explorer(mdir)
        return {"ok": True, "path": str(mdir)}

    def open_folder(self, path_str: str):
        _open_in_explorer(Path(path_str))
        return {"ok": True}

    def regen_event(self, year: int, month: int, event_id: str, hint: str = ""):
        ym = f"{year:04d}-{month:02d}"
        ev_path = YEARLY_DATA / str(year) / f"{ym}.events.json"
        if not ev_path.exists():
            return {"error": f"Немає файлу {ev_path.name}"}
        ev_data = json.loads(ev_path.read_text(encoding="utf-8"))
        event = next((e for e in (ev_data.get("events") or []) if e.get("id") == event_id), None)
        if not event:
            return {"error": f"Подію {event_id} не знайдено"}

        pack = yp.ensure_event_pack(year, ym, event)
        if not pack:
            return {"error": f"Не вдалося зібрати пакет контексту (перевір {ym}.json)"}

        try:
            diff = ya.regen_single_event(event, pack.get("messages") or [], hint=hint)
            return {"ok": True, **diff}
        except Exception as exc:  # noqa: BLE001
            return {"error": f"{type(exc).__name__}: {exc}"}

    def run(self, step: str, year: int, month: int | None = None, event_id: str | None = None, force: bool = False, selected_only: bool = False):
        if self._proc and self._proc.poll() is None:
            return {"error": "Інший крок ще виконується — дочекайся завершення."}

        export_script = str(SCRIPT_DIR / "yearly_export.py")
        analyze_script = str(SCRIPT_DIR / "yearly_analyze.py")
        pack_script = str(SCRIPT_DIR / "yearly_pack.py")

        cmds = {
            "export_month": [PY, "-u", export_script, str(year), "--month", str(month)] + (["--force"] if force else []),
            "export_year": [PY, "-u", export_script, str(year)] + (["--force"] if force else []),
            "analyze_month": [PY, "-u", analyze_script, str(year), str(month)] + (["--force"] if force else []),
            "analyze_append": [PY, "-u", analyze_script, str(year), str(month), "--keep-existing"],
            "analyze_year": [PY, "-u", analyze_script, str(year)] + (["--force"] if force else []),
            "pack_month": [PY, "-u", pack_script, str(year), str(month)]
            + (["--selected-only"] if selected_only else [])
            + (["--force"] if force else []),
            "pack_event": [PY, "-u", pack_script, str(year), "--event", str(event_id)] + (["--force"] if force else []),
        }
        if step not in cmds:
            return {"error": f"Невідомий крок: {step}"}

        if step in ("analyze_month", "analyze_append") and month:
            ym = f"{year:04d}-{month:02d}"
            self._bak_t[ym] = 0
            self._backup(year, ym)

        threading.Thread(target=self._pump, args=(step, cmds[step]), daemon=True).start()
        return {"ok": True}

    def _pump(self, step: str, cmd: list[str]):
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        try:
            p = subprocess.Popen(
                cmd,
                cwd=BASE,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
            )
            self._proc = p
            for line in p.stdout:
                self._js("YEARLY.log", line.rstrip())
            self._js("YEARLY.done", step, p.wait())
        except Exception as exc:  # noqa: BLE001
            self._js("YEARLY.log", f"Помилка запуску: {exc}")
            self._js("YEARLY.done", step, -1)

    def _js(self, fn: str, *args):
        if not self._w:
            return
        self._w.evaluate_js(f"{fn}({','.join(json.dumps(a, ensure_ascii=False) for a in args)})")

    def export_montage(self, year: int):
        out_root = OUT / f"year_{year}_montage"
        media_root = out_root / "media"
        out_root.mkdir(parents=True, exist_ok=True)
        if media_root.exists():
            shutil.rmtree(media_root)
        media_root.mkdir(parents=True, exist_ok=True)

        md_lines = [
            f"# Сценарій підсумкового відео {year}",
            "",
            f"_Згенеровано: {datetime.now(g.TZ):%Y-%m-%d %H:%M}_",
            "",
        ]
        manifest = {
            "year": year,
            "exported_at": datetime.now(g.TZ).isoformat(timespec="seconds"),
            "months": [],
        }

        total_events = 0
        total_media = 0
        months_with_events = 0

        for m in range(1, 13):
            ym = f"{year:04d}-{m:02d}"
            ev_path = YEARLY_DATA / str(year) / f"{ym}.events.json"
            if not ev_path.exists():
                continue
            ev_data = json.loads(ev_path.read_text(encoding="utf-8"))
            selected = [e for e in (ev_data.get("events") or []) if e.get("selected")]
            if not selected:
                continue

            months_with_events += 1
            month_title = MONTH_NAMES_UK[m - 1]
            month_dir_name = MONTH_SLUGS[m - 1]
            md_lines.append(f"## {month_title} ({ym})")
            md_lines.append("")

            month_export = {"month": ym, "title": month_title, "events": []}

            for ev in selected:
                total_events += 1
                eid = ev["id"]
                slug = _safe_slug(ev.get("title", ""))
                pack = yp.ensure_event_pack(year, ym, ev)
                pack_msgs = (pack or {}).get("messages") or []
                core_set = set(ev.get("message_ids") or [])
                core_msgs = [pm for pm in pack_msgs if pm["id"] in core_set and not pm.get("forwarded")]

                src_mdir = yp.media_dir(year, eid)
                dst_folder_name = f"{eid}_{slug}"
                dst_mdir = media_root / month_dir_name / dst_folder_name
                copied_files = []
                if src_mdir.exists():
                    files = sorted(f for f in src_mdir.iterdir() if f.is_file())
                    if files:
                        dst_mdir.mkdir(parents=True, exist_ok=True)
                        for f in files:
                            shutil.copy2(f, dst_mdir / f.name)
                            rel = f"media/{month_dir_name}/{dst_folder_name}/{f.name}"
                            copied_files.append(rel)
                            total_media += 1

                parts_str = ", ".join(ev.get("participants") or []) or "—"
                md_lines.append(f"### {ev.get('title') or eid}")
                md_lines.append(f"- **ID:** `{eid}`")
                md_lines.append(f"- **Дати:** {ev.get('date_range') or '—'}")
                md_lines.append(f"- **Учасники:** {parts_str}")
                md_lines.append("")
                md_lines.append(ev.get("summary") or "")
                md_lines.append("")

                if core_msgs:
                    md_lines.append("**Ключові повідомлення / цитати:**")
                    for cm in core_msgs:
                        dt_short = str(cm.get("date") or "")[:16].replace("T", " ")
                        txt = (cm.get("text") or "").replace("\n", " ")
                        md_lines.append(f"- `[{cm['id']}]` {dt_short} **{cm.get('sender')}**: {txt}")
                    md_lines.append("")

                if copied_files:
                    md_lines.append("**Медіа для монтажу:**")
                    for rel in copied_files:
                        md_lines.append(f"- `{rel}`")
                    md_lines.append("")

                month_export["events"].append(
                    {
                        "id": eid,
                        "title": ev.get("title"),
                        "summary": ev.get("summary"),
                        "date_range": ev.get("date_range"),
                        "participants": ev.get("participants") or [],
                        "message_ids": ev.get("message_ids") or [],
                        "quotes": [
                            {
                                "id": cm["id"],
                                "date": cm.get("date"),
                                "sender": cm.get("sender"),
                                "text": cm.get("text"),
                            }
                            for cm in core_msgs
                        ],
                        "media_files": copied_files,
                    }
                )

            manifest["months"].append(month_export)

        scenario_path = out_root / "scenario.md"
        events_json_path = out_root / "events.json"
        scenario_path.write_text("\n".join(md_lines), encoding="utf-8")
        events_json_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        return {
            "ok": True,
            "out_dir": str(out_root),
            "events_count": total_events,
            "media_count": total_media,
            "months_count": months_with_events,
        }


def main():
    try:
        import webview
    except ImportError:
        sys.exit("Потрібен pywebview:  pip install pywebview")

    html_path = BASE / "src" / "editor" / "yearly_editor.html"
    if not html_path.exists():
        sys.exit(f"Не знайдено файл інтерфейсу: {html_path}")

    srv, port = _start_media_server()
    api = Api(port)
    api._w = webview.create_window(
        "Підсумки року — Редактор відеовипуску",
        str(html_path),
        js_api=api,
        width=1560,
        height=940,
        min_size=(1100, 700),
    )
    try:
        webview.start()
    finally:
        srv.shutdown()


if __name__ == "__main__":
    main()
