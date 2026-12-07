"""Выгрузка сообщений Telegram-чата за год по месяцам без скачивания медиа.

Использует текущую Telethon-сессию (newspaper.session) и настройки из .env.
Сохраняет данные в отдельную от ежедневной газеты папку yearly_data/<YYYY>/<YYYY>-<MM>.json,
где вместо base64-медиа хранятся только лёгкие метаданные (kind, msg_id, duration, mime, size, media_key).

Пересланные посты из других чатов/каналов помечаются forwarded=true и без медиа
(или полностью пропускаются с флагом --skip-forwards).

Примеры запуска:
    python yearly/yearly_export.py 2026                -> выгрузить все прошедшие/текущие месяцы 2026 года
    python yearly/yearly_export.py 2026 --month 05     -> только май 2026
    python yearly/yearly_export.py 2026 --month 11 --force
"""

import argparse
import asyncio
import json
import os
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr and hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from dotenv import load_dotenv
from telethon import TelegramClient
from telethon.tl import types

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

API_ID = int(os.environ["TG_API_ID"])
API_HASH = os.environ["TG_API_HASH"]
CHAT_ID = int(os.environ["TG_CHAT_ID"])
TZ = ZoneInfo(os.getenv("TZ_NAME", "Europe/Kyiv"))
YEARLY_DATA_DIR = ROOT_DIR / "yearly_data"
SESSION_PATH = str(ROOT_DIR / "newspaper")


def month_bounds(year: int, month: int) -> tuple[datetime, datetime]:
    """Начало и конец месяца в локальной таймзоне."""
    start = datetime(year, month, 1, tzinfo=TZ)
    if month == 12:
        end = datetime(year + 1, 1, 1, tzinfo=TZ)
    else:
        end = datetime(year, month + 1, 1, tzinfo=TZ)
    return start, end


def sender_name(m) -> str:
    s = m.sender
    if s is None:
        return "Невідомий"
    first = getattr(s, "first_name", None) or getattr(s, "title", None) or "Невідомий"
    last = getattr(s, "last_name", None)
    return f"{first} {last}" if last else first


def _doc_duration(doc) -> int | None:
    if not doc:
        return None
    for attr in getattr(doc, "attributes", []) or []:
        dur = getattr(attr, "duration", None)
        if dur is not None:
            try:
                return int(round(float(dur)))
            except (TypeError, ValueError):
                return None
    return None


def _fmt_duration(sec: int | None) -> str:
    if sec is None or sec < 0:
        return ""
    mins, rem = divmod(sec, 60)
    return f" {mins}:{rem:02d}"


def extract_media_meta(m) -> tuple[str, dict | None]:
    """Возвращает (текстовая метка, метаданные медиа или None)."""
    if isinstance(m.media, types.MessageMediaPhoto) and m.photo:
        return "[фото]", {
            "kind": "photo",
            "msg_id": m.id,
            "duration": None,
            "mime": "image/jpeg",
            "size": getattr(m.file, "size", None) if m.file else None,
            "emoji": None,
            "media_key": f"photo_{m.photo.id}",
        }

    if isinstance(m.media, types.MessageMediaDocument) and m.document:
        mime = (m.file.mime_type or "") if m.file else ""
        size = getattr(m.file, "size", None) if m.file else None
        dur = _doc_duration(m.document)
        key = f"doc_{m.document.id}"

        if m.sticker:
            emoji = getattr(m.file, "emoji", None) if m.file else None
            if mime == "application/x-tgsticker":
                kind = "animated_sticker"
            elif mime == "video/webm":
                kind = "video_sticker"
            else:
                kind = "sticker"
            tag = f"[стікер {emoji}]" if emoji else "[стікер]"
            return tag, {
                "kind": kind,
                "msg_id": m.id,
                "duration": dur,
                "mime": mime or "image/webp",
                "size": size,
                "emoji": emoji,
                "media_key": key,
            }

        if m.gif:
            return "[gif]", {
                "kind": "gif",
                "msg_id": m.id,
                "duration": dur,
                "mime": mime or "video/mp4",
                "size": size,
                "emoji": None,
                "media_key": key,
            }

        if getattr(m, "video_note", False):
            return f"[кружок{_fmt_duration(dur)}]", {
                "kind": "video_note",
                "msg_id": m.id,
                "duration": dur,
                "mime": mime or "video/mp4",
                "size": size,
                "emoji": None,
                "media_key": key,
            }

        if m.voice:
            return f"[голосове{_fmt_duration(dur)}]", {
                "kind": "voice",
                "msg_id": m.id,
                "duration": dur,
                "mime": mime or "audio/ogg",
                "size": size,
                "emoji": None,
                "media_key": key,
            }

        if m.video:
            return f"[відео{_fmt_duration(dur)}]", {
                "kind": "video",
                "msg_id": m.id,
                "duration": dur,
                "mime": mime or "video/mp4",
                "size": size,
                "emoji": None,
                "media_key": key,
            }

        name = getattr(m.file, "name", None) if m.file else None
        tag = f"[файл: {name}]" if name else "[файл]"
        return tag, {
            "kind": "document",
            "msg_id": m.id,
            "duration": dur,
            "mime": mime or "application/octet-stream",
            "size": size,
            "emoji": None,
            "filename": name,
            "media_key": key,
        }

    if isinstance(m.media, types.MessageMediaPoll):
        q = getattr(getattr(m.media, "poll", None), "question", None)
        q = getattr(q, "text", q)
        return (f"[опитування: {q}]" if q else "[опитування]"), None

    return "", None


async def forward_source(m, cache: dict) -> str | None:
    """Название канала/чата/пользователя, откуда переслано сообщение."""
    f = m.forward
    if not f:
        return None
    key = getattr(f, "chat_id", None) or getattr(f, "sender_id", None) or f.from_name
    if key in cache:
        return cache[key]
    name = None
    try:
        ent = f.chat or f.sender
        if not ent:
            getter = f.get_chat() if hasattr(f, "get_chat") else None
            if getter:
                ent = await asyncio.wait_for(getter, timeout=5)
            if not ent and hasattr(f, "get_sender"):
                ent = await asyncio.wait_for(f.get_sender(), timeout=5)
        name = getattr(ent, "title", None) or getattr(ent, "first_name", None)
    except Exception:
        pass
    name = name or f.from_name or "невідоме джерело"
    cache[key] = name
    return name


async def export_month(
    client: TelegramClient,
    year: int,
    month: int,
    out_dir: Path,
    fwd_cache: dict,
    *,
    force: bool = False,
    skip_forwards: bool = False,
) -> Path | None:
    ym = f"{year:04d}-{month:02d}"
    out_path = out_dir / f"{ym}.json"
    if out_path.exists() and not force:
        print(f"[{ym}] Вже вивантажено ({out_path.name}) — пропускаю.")
        return out_path

    start, end = month_bounds(year, month)
    print(f"[{ym}] Починаю вивантаження ({start:%Y-%m-%d} .. {end:%Y-%m-%d})...")

    messages = []
    media_stats = Counter()
    forwarded_count = 0
    processed = 0

    async for m in client.iter_messages(CHAT_ID, offset_date=start, reverse=True):
        if m.date >= end:
            break
        if m.action:
            continue

        is_fwd = bool(m.fwd_from)
        if is_fwd and skip_forwards:
            forwarded_count += 1
            continue

        tag, media_meta = extract_media_meta(m)
        if is_fwd:
            media_meta = None
            forwarded_count += 1
            fwd_src = await forward_source(m, fwd_cache)
        else:
            fwd_src = None

        text = " ".join(filter(None, [tag, m.message or ""])).strip()
        if not text:
            continue

        if media_meta:
            media_stats[media_meta["kind"]] += 1

        local_dt = m.date.astimezone(TZ)
        messages.append(
            {
                "id": m.id,
                "date": local_dt.isoformat(timespec="seconds"),
                "time": local_dt.strftime("%H:%M"),
                "sender_id": m.sender_id,
                "sender": sender_name(m),
                "reply_to": m.reply_to_msg_id,
                "text": text,
                "forwarded": is_fwd,
                "fwd_source": fwd_src,
                "media": media_meta,
            }
        )
        processed += 1
        if processed % 200 == 0:
            print(f"  [{ym}] опрацьовано {processed} повідомлень...", flush=True)

    payload = {
        "year": year,
        "month": ym,
        "chat_id": CHAT_ID,
        "exported_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "messages": messages,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    size_kb = out_path.stat().st_size / 1024
    kinds_str = ", ".join(f"{k}:{v}" for k, v in sorted(media_stats.items())) or "немає"
    print(
        f"[{ym}] Готово: {len(messages)} повідомлень (пересланих: {forwarded_count}, "
        f"медіа: {kinds_str}) -> {out_path} ({size_kb:.0f} КБ)"
    )
    return out_path


async def run_export(args):
    year = args.year
    now = datetime.now(TZ)
    out_dir = YEARLY_DATA_DIR / str(year)
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.month is not None:
        months = [args.month]
    else:
        months = []
        for m in range(1, 13):
            start, _ = month_bounds(year, m)
            if start > now and not args.include_future:
                print(f"[{year:04d}-{m:02d}] Місяць ще не настав — пропускаю.")
                continue
            months.append(m)

    if not args.force and all((out_dir / f"{year:04d}-{m:02d}.json").exists() for m in months):
        print(f"Усі вибрані місяці за {year} рік вже вивантажені. Використай --force для оновлення.")
        return

    fwd_cache: dict = {}
    client = TelegramClient(SESSION_PATH, API_ID, API_HASH)
    await client.start()
    try:
        for m in months:
            await export_month(
                client,
                year,
                m,
                out_dir,
                fwd_cache,
                force=args.force,
                skip_forwards=args.skip_forwards,
            )
    finally:
        await client.disconnect()


def parse_args():
    parser = argparse.ArgumentParser(description="Выгрузка сообщений за год по месяцам без медиа.")
    parser.add_argument(
        "year",
        nargs="?",
        type=int,
        default=datetime.now(TZ).year,
        help="Год выгрузки (по умолчанию текущий)",
    )
    parser.add_argument("--month", type=int, choices=range(1, 13), help="Конкретный месяц (1-12)")
    parser.add_argument("--force", action="store_true", help="Перезаписать уже выгруженные месяцы")
    parser.add_argument(
        "--skip-forwards",
        action="store_true",
        help="Не сохранять пересланные сообщения из других чатов/каналов",
    )
    parser.add_argument(
        "--include-future",
        action="store_true",
        help="Не пропускать ещё не наступившие месяцы",
    )
    return parser.parse_args()


def main():
    args = parse_args()
    asyncio.run(run_export(args))


if __name__ == "__main__":
    main()
