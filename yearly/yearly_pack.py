"""Сборщик контекстных пакетов событий и ленивый загрузчик медиа через Telethon.

Все данные хранятся отдельно от ежедневной газеты в yearly_data/<YYYY>/:
- yearly_data/<YYYY>/packs/<event_id>.json
- yearly_data/<YYYY>/media/<event_id>/

Примеры запуска:
    python yearly/yearly_pack.py 2026 05                      -> все события мая
    python yearly/yearly_pack.py 2026 05 --selected-only      -> только отмеченные «У відео»
    python yearly/yearly_pack.py 2026 --event 2026-05_evt_02  -> одно конкретное событие
    python yearly/yearly_pack.py 2026 05 --no-download        -> только текстовые пакеты без Telethon
"""

import argparse
import asyncio
import json
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr and hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from dotenv import load_dotenv
from telethon import TelegramClient
from telethon.errors import FloodWaitError

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

API_ID = int(os.environ["TG_API_ID"])
API_HASH = os.environ["TG_API_HASH"]
CHAT_ID = int(os.environ["TG_CHAT_ID"])
TZ = ZoneInfo(os.getenv("TZ_NAME", "Europe/Kyiv"))

YEARLY_DATA_DIR = ROOT_DIR / "yearly_data"
SESSION_PATH = str(ROOT_DIR / "newspaper")

DOWNLOADABLE_KINDS = {
    "photo",
    "video",
    "video_note",
    "voice",
    "gif",
    "sticker",
    "video_sticker",
    "animated_sticker",
    "document",
}

KIND_EXT = {
    "photo": ".jpg",
    "video": ".mp4",
    "video_note": ".mp4",
    "voice": ".ogg",
    "gif": ".mp4",
    "sticker": ".webp",
    "video_sticker": ".webm",
    "animated_sticker": ".tgs",
}

MIME_EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "application/pdf": ".pdf",
}


def year_dir(year: int) -> Path:
    return YEARLY_DATA_DIR / str(year)


def pack_path(year: int, event_id: str) -> Path:
    return year_dir(year) / "packs" / f"{event_id}.json"


def media_dir(year: int, event_id: str) -> Path:
    return year_dir(year) / "media" / event_id


def media_cache_dir(year: int) -> Path:
    return year_dir(year) / "media" / "_cache"


CACHEABLE_MAX_BYTES = 20 * 1024 * 1024  # Кэшируем дубликаты (стикеры/гиф/фото/небольшие видео) до 20 МБ


def _ext_for_media(media_meta: dict) -> str:
    kind = media_meta.get("kind") or "document"
    if kind in KIND_EXT:
        return KIND_EXT[kind]
    fname = media_meta.get("filename") or ""
    if "." in fname:
        suf = Path(fname).suffix.lower()
        if suf and len(suf) <= 8:
            return suf
    mime = (media_meta.get("mime") or "").split(";")[0].strip().lower()
    return MIME_EXT.get(mime, ".bin")


def _target_filename(msg_id: int, media_meta: dict) -> str:
    kind = media_meta.get("kind") or "media"
    return f"{msg_id}_{kind}{_ext_for_media(media_meta)}"


def build_event_pack(
    year: int,
    ym: str,
    event: dict,
    month_msgs: list[dict],
    buffer_size: int = 4,
) -> dict:
    """Формирует и сохраняет контекстный пакет события из сообщений месяца."""
    event_id = event["id"]
    core_ids = [int(x) for x in (event.get("message_ids") or [])]
    core_set = set(core_ids)

    idx_by_id = {m["id"]: idx for idx, m in enumerate(month_msgs)}
    by_id = {m["id"]: m for m in month_msgs}
    children: dict[int, list[int]] = {}
    for m in month_msgs:
        rep = m.get("reply_to")
        if rep:
            children.setdefault(rep, []).append(m["id"])

    selected_ids: set[int] = set(core_set)

    total = len(month_msgs)
    for mid in core_ids:
        idx = idx_by_id.get(mid)
        if idx is None:
            continue
        lo = max(0, idx - buffer_size)
        hi = min(total - 1, idx + buffer_size)
        for j in range(lo, hi + 1):
            selected_ids.add(month_msgs[j]["id"])

    for mid in core_ids:
        cur = by_id.get(mid)
        hops = 0
        while cur and cur.get("reply_to") and hops < 10:
            parent_id = cur["reply_to"]
            if parent_id in by_id:
                selected_ids.add(parent_id)
                cur = by_id[parent_id]
            else:
                break
            hops += 1
        for child_id in children.get(mid, []):
            selected_ids.add(child_id)

    mdir = media_dir(year, event_id)
    prev_files: dict[int, str] = {}
    ppath = pack_path(year, event_id)
    if ppath.exists():
        try:
            old_pack = json.loads(ppath.read_text(encoding="utf-8"))
            for pm in old_pack.get("messages") or []:
                if pm.get("media_file") and (mdir / pm["media_file"]).exists():
                    prev_files[pm["id"]] = pm["media_file"]
        except Exception:
            pass

    pack_msgs = []
    for m in month_msgs:
        mid = m["id"]
        if mid not in selected_ids:
            continue
        media_meta = None if m.get("forwarded") else m.get("media")
        mfile = prev_files.get(mid)
        if not mfile and media_meta and media_meta.get("kind") in DOWNLOADABLE_KINDS:
            candidate = _target_filename(mid, media_meta)
            if (mdir / candidate).exists():
                mfile = candidate

        pack_msgs.append(
            {
                "id": mid,
                "date": m.get("date"),
                "time": m.get("time"),
                "sender": m.get("sender"),
                "reply_to": m.get("reply_to"),
                "text": m.get("text") or "",
                "is_core": mid in core_set,
                "forwarded": bool(m.get("forwarded")),
                "fwd_source": m.get("fwd_source"),
                "media": media_meta,
                "media_file": mfile,
            }
        )

    pack = {
        "event_id": event_id,
        "month": ym,
        "core_message_ids": core_ids,
        "packed_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "messages": pack_msgs,
    }
    ppath.parent.mkdir(parents=True, exist_ok=True)
    ppath.write_text(json.dumps(pack, ensure_ascii=False, indent=2), encoding="utf-8")
    return pack


def ensure_event_pack(year: int, ym: str, event: dict, buffer_size: int = 4) -> dict | None:
    """Возвращает пакет события; если файла пакета ещё нет — собирает из YYYY-MM.json."""
    ppath = pack_path(year, event["id"])
    if ppath.exists():
        return json.loads(ppath.read_text(encoding="utf-8"))
    month_file = year_dir(year) / f"{ym}.json"
    if not month_file.exists():
        return None
    month_data = json.loads(month_file.read_text(encoding="utf-8"))
    return build_event_pack(year, ym, event, month_data.get("messages") or [], buffer_size=buffer_size)


def _cache_file_for(year: int, media_meta: dict) -> Path | None:
    mkey = media_meta.get("media_key")
    if not mkey:
        return None
    size = media_meta.get("size") or 0
    if size > CACHEABLE_MAX_BYTES:
        return None
    safe_key = "".join(ch if ch.isalnum() or ch in "_.-" else "_" for ch in str(mkey))
    return media_cache_dir(year) / f"{safe_key}{_ext_for_media(media_meta)}"


async def download_packs_media(
    client: TelegramClient,
    year: int,
    packs: list[tuple[dict, Path]],
    *,
    force: bool = False,
    workers: int = 6,
) -> int:
    """Скачивает недостающие медиафайлы параллельно с кэшированием по media_key."""
    pending: list[tuple[dict, dict, Path, Path, Path | None]] = []
    touched_packs: dict[Path, dict] = {}
    reused_count = 0

    for pack, ppath in packs:
        event_id = pack["event_id"]
        mdir = media_dir(year, event_id)
        changed = False
        for pm in pack.get("messages") or []:
            if pm.get("forwarded"):
                continue
            media_meta = pm.get("media")
            if not isinstance(media_meta, dict):
                continue
            if media_meta.get("kind") not in DOWNLOADABLE_KINDS:
                continue
            fname = _target_filename(pm["id"], media_meta)
            target = mdir / fname
            cfile = _cache_file_for(year, media_meta)

            if target.exists() and target.stat().st_size > 0 and not force:
                if pm.get("media_file") != fname:
                    pm["media_file"] = fname
                    changed = True
                if cfile and not cfile.exists() and target.stat().st_size <= CACHEABLE_MAX_BYTES:
                    cfile.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(target, cfile)
                continue

            if not force and cfile and cfile.exists() and cfile.stat().st_size > 0:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(cfile, target)
                pm["media_file"] = fname
                changed = True
                reused_count += 1
                continue

            pending.append((pack, pm, target, ppath, cfile))
        if changed:
            ppath.write_text(json.dumps(pack, ensure_ascii=False, indent=2), encoding="utf-8")

    if reused_count:
        print(f"Взято з локального кешу (повторні стікери/медіа): {reused_count}")

    if not pending:
        print("Усі медіа для вибраних подій вже завантажено.")
        return reused_count

    # Группируем дубликаты по media_key в рамках одного запуска, чтобы не качать дважды
    jobs: list[tuple[dict, dict, Path, Path, Path | None, list[tuple[dict, dict, Path, Path]]]] = []
    by_cfile: dict[Path, int] = {}
    for pack, pm, target, ppath, cfile in pending:
        if cfile is not None and cfile in by_cfile:
            jobs[by_cfile[cfile]][5].append((pack, pm, target, ppath))
        else:
            if cfile is not None:
                by_cfile[cfile] = len(jobs)
            jobs.append((pack, pm, target, ppath, cfile, []))

    dup_saved = len(pending) - len(jobs)
    print(
        f"Потрібно завантажити унікальних файлів: {len(jobs)} "
        f"(дублікатів у черзі: {dup_saved}, потоків: {workers})"
    )

    unique_ids = sorted({pm["id"] for _, pm, _, _, _, _ in jobs})
    tg_by_id: dict[int, object] = {}
    for i in range(0, len(unique_ids), 100):
        batch = unique_ids[i : i + 100]
        fetched = await client.get_messages(CHAT_ID, ids=batch)
        if not isinstance(fetched, list):
            fetched = [fetched]
        for msg in fetched:
            if msg is not None:
                tg_by_id[msg.id] = msg

    sem = asyncio.Semaphore(max(1, workers))
    lock = asyncio.Lock()
    downloaded = 0
    done_jobs = 0
    total_jobs = len(jobs)

    async def _worker(job):
        nonlocal downloaded, done_jobs
        pack, pm, target, ppath, cfile, dups = job
        mid = pm["id"]
        kind = pm["media"]["kind"]
        tg_msg = tg_by_id.get(mid)

        if tg_msg is None or not getattr(tg_msg, "media", None):
            async with lock:
                done_jobs += 1
                print(f"  [{done_jobs}/{total_jobs}] ! повідомлення {mid} не знайдено або без медіа")
            return

        async with sem:
            target.parent.mkdir(parents=True, exist_ok=True)
            saved = None
            err = None
            for attempt in range(2):
                try:
                    saved = await asyncio.wait_for(tg_msg.download_media(file=str(target)), timeout=180)
                    err = None
                    break
                except FloodWaitError as fw:
                    wait_s = int(getattr(fw, "seconds", 5)) + 1
                    print(f"  ! FloodWait {wait_s} с для {target.name}, чекаю...", flush=True)
                    await asyncio.sleep(wait_s)
                    err = fw
                except Exception as exc:
                    err = exc
                    break

        async with lock:
            done_jobs += 1
            if err is not None:
                print(f"  [{done_jobs}/{total_jobs}] {pack['event_id']} <- {target.name} ({kind}): помилка {err}")
                return

            if not saved or not Path(saved).exists():
                print(f"  [{done_jobs}/{total_jobs}] {pack['event_id']} <- {target.name} ({kind}): порожньо")
                return

            saved_path = Path(saved)
            if saved_path != target:
                saved_path.replace(target)

            pm["media_file"] = target.name
            touched_packs[ppath] = pack
            downloaded += 1
            size_kb = target.stat().st_size / 1024

            if cfile and target.stat().st_size <= CACHEABLE_MAX_BYTES:
                cfile.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, cfile)

            for d_pack, d_pm, d_target, d_ppath in dups:
                d_target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, d_target)
                d_pm["media_file"] = d_target.name
                touched_packs[d_ppath] = d_pack
                downloaded += 1

            dup_note = f" (+{len(dups)} копій)" if dups else ""
            print(f"  [{done_jobs}/{total_jobs}] {pack['event_id']} <- {target.name} ({kind}) OK ({size_kb:.0f} КБ){dup_note}")

            if done_jobs % 20 == 0:
                for tp_path, tp_pack in touched_packs.items():
                    tp_path.write_text(json.dumps(tp_pack, ensure_ascii=False, indent=2), encoding="utf-8")
                touched_packs.clear()

    await asyncio.gather(*(_worker(j) for j in jobs))

    for tp_path, tp_pack in touched_packs.items():
        tp_path.write_text(json.dumps(tp_pack, ensure_ascii=False, indent=2), encoding="utf-8")

    return downloaded + reused_count


async def run_pack(args):
    year = args.year
    ydir = year_dir(year)

    if args.event:
        ym = args.event[:7]
        months_to_process = [ym]
    elif args.month is not None:
        months_to_process = [f"{year:04d}-{args.month:02d}"]
    else:
        months_to_process = [f"{year:04d}-{m:02d}" for m in range(1, 13)]

    prepared_packs: list[tuple[dict, Path]] = []
    updated_event_files: list[tuple[Path, dict, list[str]]] = []

    for ym in months_to_process:
        ev_file = ydir / f"{ym}.events.json"
        msg_file = ydir / f"{ym}.json"
        if not ev_file.exists():
            continue
        if not msg_file.exists():
            print(f"[{ym}] Немає сирих повідомлень {msg_file.name} — пропускаю.")
            continue

        ev_data = json.loads(ev_file.read_text(encoding="utf-8"))
        month_msgs = json.loads(msg_file.read_text(encoding="utf-8")).get("messages") or []
        events = ev_data.get("events") or []

        targets = []
        for ev in events:
            if args.event and ev.get("id") != args.event:
                continue
            if args.selected_only and not ev.get("selected"):
                continue
            targets.append(ev)

        if not targets:
            continue

        print(f"[{ym}] Збираю контекст для подій: {len(targets)}")
        packed_ids = []
        for ev in targets:
            pack = build_event_pack(year, ym, ev, month_msgs, buffer_size=args.buffer)
            ppath = pack_path(year, ev["id"])
            prepared_packs.append((pack, ppath))
            packed_ids.append(ev["id"])
            ev["packed"] = True

        updated_event_files.append((ev_file, ev_data, packed_ids))

    if not prepared_packs:
        print("Немає подій для пакування (перевір місяць, --event або прапорець selected).")
        return

    if not args.no_download:
        need_dl = args.force or any(
            not pm.get("forwarded")
            and isinstance(pm.get("media"), dict)
            and pm["media"].get("kind") in DOWNLOADABLE_KINDS
            and not (media_dir(year, pack["event_id"]) / _target_filename(pm["id"], pm["media"])).exists()
            for pack, _ in prepared_packs
            for pm in (pack.get("messages") or [])
        )
        if need_dl:
            client = TelegramClient(SESSION_PATH, API_ID, API_HASH)
            await client.start()
            try:
                count = await download_packs_media(
                    client, year, prepared_packs, force=args.force, workers=args.workers
                )
                print(f"Завантажено/скопійовано медіафайлів: {count}")
            finally:
                await client.disconnect()
        else:
            print("Усі медіафайли вже є локально — підключення до Telegram не потрібне.")

    for ev_file, ev_data, _ in updated_event_files:
        ev_file.write_text(json.dumps(ev_data, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"Готово: опрацьовано пакетів: {len(prepared_packs)}.")


def parse_args():
    parser = argparse.ArgumentParser(description="Сбор контекста и скачивание медиа для событий года.")
    parser.add_argument(
        "year",
        nargs="?",
        type=int,
        default=datetime.now(TZ).year,
        help="Год (по умолчанию текущий)",
    )
    parser.add_argument("month", nargs="?", type=int, choices=range(1, 13), help="Месяц (1-12)")
    parser.add_argument("--event", type=str, help="ID конкретного события (например, 2026-05_evt_01)")
    parser.add_argument("--selected-only", action="store_true", help="Только события с selected=true")
    parser.add_argument("--buffer", type=int, default=4, help="Сколько сообщений до/после брать в контекст (по умолчанию 4)")
    parser.add_argument("--force", action="store_true", help="Перекачать уже существующие медиафайлы")
    parser.add_argument("--no-download", action="store_true", help="Собрать только JSON-пакеты без скачивания медиа")
    parser.add_argument("--workers", type=int, default=6, help="Количество параллельных загрузок (по умолчанию 6)")
    return parser.parse_args()


def main():
    args = parse_args()
    asyncio.run(run_pack(args))


if __name__ == "__main__":
    main()
