"""ИИ-анализ выгруженных месяцев года для новогоднего новостного видеовыпуска.

Переиспользует клиент Ollama Cloud (ollama_json), чанкер (chunk_lines),
санитайзер (sanitize_text) и локальный кэш описаний медіа (load_media_cache) из generate.py.
Все годовые данные читаются и сохраняются в yearly_data/<YYYY>/.

Примеры запуска:
    python yearly/yearly_analyze.py 2026            -> все выгруженные месяцы года
    python yearly/yearly_analyze.py 2026 05         -> конкретный месяц
    python yearly/yearly_analyze.py 2026 05 --force -> переанализировать (с бэкапом старой версии)
"""

import argparse
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path

if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr and hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import generate as g

YEARLY_DATA_DIR = ROOT_DIR / "yearly_data"

EVENT_ITEM_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "summary": {"type": "string"},
        "date_range": {"type": "string"},
        "participants": {"type": "array", "items": {"type": "string"}},
        "message_ids": {"type": "array", "items": {"type": "integer"}},
    },
    "required": ["title", "summary", "date_range", "participants", "message_ids"],
}

MONTH_EVENTS_SCHEMA = {
    "type": "object",
    "properties": {
        "events": {"type": "array", "items": EVENT_ITEM_SCHEMA},
    },
    "required": ["events"],
}

CHUNK_SYSTEM_PROMPT = """Ти — сценарист і редактор новорічного підсумкового відео у стилі сатиричного випуску новин для дружнього Telegram-чату.
Тобі дають фрагмент переписки за місяць (переслані репости з інших пабліків вже відфільтровані).

Формат рядків:
[id] ДД.ММ ГГ:ХХ Автор (↪id_відповіді): текст

Твоє завдання — витягти з цього фрагмента найяскравіші інфоповоди для відео:
- гучні суперечки, драми, локальні меми, епічні факапи, абсурдні ситуації, смішні діалоги, важливі події учасників;
- НЕ пиши суху статистику («хто скільки написав повідомлень») і не вигадуй фактів.

Правила для кожного запису у масиві events:
- title: короткий, влучний телевізійний заголовок (3–8 слів, українською, без капслоку і без [id]).
- summary: живий опис сюжету (2–4 речення українською) для підводки ведучого, з суттю інтриги/жарту та іменами учасників, без номерів [id] у тексті.
- date_range: діапазон дат у форматі "YYYY-MM-DD" або "YYYY-MM-DD – YYYY-MM-DD".
- participants: список головних дійових осіб (точні імена з чату).
- message_ids: масив точних числових id повідомлень-доказів (3–10 найяскравіших повідомлень: зачин, ключові репліки, медіа, розв'язка). Бери ТІЛЬКИ реальні id з переписки!

Знайди 6–16 найкращих подій фрагмента (якщо фрагмент майже порожній — менше).
Відповідай ЛИШЕ JSON-об'єктом {"events": [...]}."""

MONTH_DIRECT_SYSTEM_PROMPT = """Ти — головний редактор новорічного підсумкового відео у стилі сатиричного телевізійного випуску новин для дружнього Telegram-чату.
Тобі дають переписку чату за весь місяць {month} (репости з інших пабліків вже прибрані).

Формат рядків:
[id] ДД.ММ ГГ:ХХ Автор (↪id_відповіді): текст

Відбери 15–25 найяскравіших подій місяця, які круто виглядатимуть у відеовипуску новин:
- сюжети, локальні меми, смішні драми, конфлікти, мемні вкиди, яскраві моменти з кружками/фото/відео;
- НЕ додавай суху статистику та рутинне «привіт/добраніч».

Для кожної події заповни:
- title: влучний новинний заголовок (3–8 слів українською, без [id] і без капслоку).
- summary: 2–4 живих, гострих речення українською для сценарію ведучого (хто, що зробив, чому це смішно/драматично і чим закінчилось), без [id] у тексті.
- date_range: точна дата або діапазон у форматі "YYYY-MM-DD" або "YYYY-MM-DD – YYYY-MM-DD".
- participants: список ключових учасників події (точні імена як у чаті).
- message_ids: 3–12 точних числових id повідомлень-доказів (ключові репліки та медіа цієї історії). Використовуй ТІЛЬКИ існуючі id із переписки!

Відповідай ЛИШЕ одним JSON-об'єктом {"events": [...]} без пояснень."""

MONTH_MERGE_SYSTEM_PROMPT = """Ти — головний редактор новорічного підсумкового відео у стилі випуску новин.
Нижче — списки подій-кандидатів, зібраних по тижнях за місяць {month}.

Твоє завдання — звести їх у фінальний список з 15–25 найсильніших подій місяця:
1. Об'єднай дублікати та продовження однієї історії між сусідніми тижнями в одну цілісну подію (об'єднай participants і найвлучніші message_ids, розшир date_range).
2. Відкинь дріб'язкові та прохідні теми — залиш головні сюжети, меми, драми та інфоповоди, які реально смішно або цікаво показати у річному відео.
3. Жодних вигаданих фактів або id — зберігай ТІЛЬКИ надані message_ids.
4. У title і summary — жодних [id] у квадратних дужках; пиши українською, живо і влучно.

Формат кожної події: title, summary (2–4 речення), date_range ("YYYY-MM-DD" або "YYYY-MM-DD – YYYY-MM-DD"), participants, message_ids.
Відповідай ЛИШЕ JSON-об'єктом {"events": [...]}."""

REGEN_EVENT_SYSTEM_PROMPT = """Ти — редактор сценарію новорічного підсумкового відео у стилі випуску новин дружнього чату.
Твоє завдання — переписати ОДНУ подію виключно на основі наданого локального пакета повідомлень цієї події та побажань редактора.

Правила:
- Пиши українською, живо й дотепно, у стилі новинного сюжету для відео (без сухої статистики і без вигадок).
- НЕ вставляй номери [id] у title чи summary.
- title: 3–8 слів, без капслоку.
- summary: 2–4 речення (якщо редактор не просив інший обсяг).
- date_range: "YYYY-MM-DD" або "YYYY-MM-DD – YYYY-MM-DD" за датами пакета.
- participants: точні імена учасників із пакета.
- message_ids: точні числові id ключових повідомлень-доказів ТІЛЬКИ з наданого пакета (непересланих).

Відповідай ЛИШЕ одним JSON-об'єктом:
{"title": "...", "summary": "...", "date_range": "...", "participants": ["..."], "message_ids": [123, 456]}."""


def _year_dir(year: int) -> Path:
    return YEARLY_DATA_DIR / str(year)


def _backup_events(year: int, ym: str):
    path = _year_dir(year) / f"{ym}.events.json"
    if not path.exists():
        return
    bak_dir = _year_dir(year) / "backups"
    bak_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    (bak_dir / f"{ym}.events.{stamp}.json").write_bytes(path.read_bytes())


def _msg_dt(m: dict) -> datetime | None:
    raw = m.get("date")
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        return None


def fmt_yearly_line(
    m: dict,
    fwd_lookup: dict[int, dict],
    media_cache: dict[str, dict] | None = None,
) -> str:
    """Форматирует одно не-пересланное сообщение для промпта Ollama."""
    dt = _msg_dt(m)
    stamp = dt.strftime("%d.%m %H:%M") if dt else (m.get("time") or "")
    rep_id = m.get("reply_to")
    if rep_id:
        if rep_id in fwd_lookup:
            src = fwd_lookup[rep_id].get("fwd_source") or "пабліку"
            reply = f" ↪репост_з_«{src}»"
        else:
            reply = f" ↪{rep_id}"
    else:
        reply = ""

    text = (m.get("text") or "").replace("\n", " ").strip()
    media = m.get("media")
    if media_cache and isinstance(media, dict):
        mkey = media.get("media_key")
        desc = (media_cache.get(mkey) or {}).get("description") if mkey else None
        if desc:
            text = re.sub(r"\[(фото|gif|відео|кружок|стікер[^\]]*)\]", rf"[\1: {desc}]", text, count=1)

    return f"[{m['id']}] {stamp} {m.get('sender') or 'Невідомий'}{reply}: {text}"


def build_weekly_chunks(
    msgs: list[dict],
    fwd_lookup: dict[int, dict],
    media_cache: dict[str, dict],
    limit: int,
) -> list[str]:
    """Группирует не-пересланные сообщения по календарным неделям и пакует в чанки <= limit."""
    weeks: list[tuple[tuple[int, int], list[str]]] = []
    cur_week: tuple[int, int] | None = None
    cur_lines: list[str] = []

    for m in msgs:
        dt = _msg_dt(m)
        wk = (dt.isocalendar().year, dt.isocalendar().week) if dt else (0, 0)
        line = fmt_yearly_line(m, fwd_lookup, media_cache)
        if wk != cur_week:
            if cur_lines:
                weeks.append((cur_week, cur_lines))
            cur_week = wk
            cur_lines = [line]
        else:
            cur_lines.append(line)
    if cur_lines and cur_week is not None:
        weeks.append((cur_week, cur_lines))

    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0

    for _, w_lines in weeks:
        w_text = "\n".join(w_lines)
        if len(w_text) > limit:
            if buf:
                chunks.append("\n".join(buf))
                buf, buf_len = [], 0
            chunks.extend(g.chunk_lines(w_lines, limit))
            continue

        if buf and buf_len + len(w_text) + 1 > limit:
            chunks.append("\n".join(buf))
            buf, buf_len = [], 0
        buf.append(w_text)
        buf_len += len(w_text) + 1

    if buf:
        chunks.append("\n".join(buf))

    return chunks


def _clean_participants(raw_list, valid_senders: set[str]) -> list[str]:
    out: list[str] = []
    seen = set()
    if not isinstance(raw_list, list):
        return out
    for item in raw_list:
        name = g.sanitize_text(str(item or "")).strip()
        if not name or name in seen:
            continue
        seen.add(name)
        out.append(name)
    if valid_senders:
        known = [n for n in out if n in valid_senders]
        if known:
            return known
    return out


def _normalize_event_item(
    raw: dict,
    valid_ids: set[int],
    msg_by_id: dict[int, dict],
) -> dict | None:
    if not isinstance(raw, dict):
        return None
    title = g.sanitize_text(str(raw.get("title") or "")).strip()
    summary = g.sanitize_text(str(raw.get("summary") or "")).strip()
    if not title or not summary:
        return None

    mids = []
    seen_mid = set()
    for mid in g.as_int_list(raw.get("message_ids")):
        if mid in valid_ids and mid not in seen_mid:
            seen_mid.add(mid)
            mids.append(mid)
    mids.sort()

    date_range = g.sanitize_text(str(raw.get("date_range") or "")).strip()
    if not date_range and mids:
        dates = [str(msg_by_id[mid].get("date") or "")[:10] for mid in mids]
        dates = [d for d in dates if d]
        if dates:
            date_range = dates[0] if dates[0] == dates[-1] else f"{dates[0]} – {dates[-1]}"

    valid_senders = {m.get("sender", "") for m in msg_by_id.values() if m.get("sender")}
    participants = _clean_participants(raw.get("participants"), valid_senders)
    if not participants and mids:
        seen_p = set()
        for mid in mids:
            s = msg_by_id[mid].get("sender")
            if s and s not in seen_p:
                seen_p.add(s)
                participants.append(s)

    return {
        "title": title,
        "summary": summary,
        "date_range": date_range,
        "participants": participants,
        "message_ids": mids,
    }


def _validate_events_response(
    raw_obj: dict,
    valid_ids: set[int],
    msg_by_id: dict[int, dict],
    *,
    allow_empty: bool = False,
) -> dict:
    if not isinstance(raw_obj, dict) or not isinstance(raw_obj.get("events"), list):
        raise ValueError("Відповідь моделі не містить масив events")
    cleaned = []
    for item in raw_obj["events"]:
        ev = _normalize_event_item(item, valid_ids, msg_by_id)
        if ev:
            cleaned.append(ev)
    if not cleaned and not allow_empty:
        raise ValueError("Модель не повернула жодної коректної події")
    return {"events": cleaned}


def _norm_title(text: str) -> str:
    return re.sub(r"[^\wа-яіїєґ]+", " ", (text or "").lower()).strip()


def _is_duplicate_event(cand: dict, existing: list[dict]) -> bool:
    cand_title = _norm_title(cand.get("title", ""))
    cand_ids = set(cand.get("message_ids") or [])
    for ex in existing:
        if cand_title and cand_title == _norm_title(ex.get("title", "")):
            return True
        ex_ids = set(ex.get("message_ids") or [])
        shared = cand_ids & ex_ids
        if len(shared) >= 2 or (shared and cand_ids and len(shared) >= len(cand_ids) * 0.5):
            return True
    return False


def _next_event_index(existing: list[dict], ym: str) -> int:
    max_idx = len(existing)
    pat = re.compile(rf"^{re.escape(ym)}_evt_(\d+)")
    for ex in existing:
        m = pat.match(str(ex.get("id") or ""))
        if m:
            max_idx = max(max_idx, int(m.group(1)))
    return max_idx + 1


def _existing_context_note(existing: list[dict]) -> str:
    brief = [
        {
            "title": e.get("title", ""),
            "date_range": e.get("date_range", ""),
            "message_ids": e.get("message_ids") or [],
        }
        for e in existing
    ]
    need = max(5, 25 - len(existing))
    return (
        f"\n\nРЕЖИМ ДОБОРУ НОВИХ ПОДІЙ: у цьому місяці ВЖЕ збережено {len(existing)} подій (список нижче).\n"
        f"НЕ повторюй їх, НЕ переписуй і НЕ перетинайся з ними по message_ids або сюжету.\n"
        f"Знайди ДОДАТКОВІ {need} (або скільки знайдеться) інших помітних подій місяця, яких ще немає у списку.\n"
        f"Поверни ЛИШЕ нові події (якщо нових гідних сюжетів немає — поверни {{\"events\": []}}).\n"
        f"Вже існуючі події:\n{json.dumps(brief, ensure_ascii=False, indent=2)}"
    )


def analyze_month(
    year: int,
    month: int,
    *,
    force: bool = False,
    keep_existing: bool = False,
) -> Path | None:
    if not g.OLLAMA_API_KEY:
        sys.exit("Не задано OLLAMA_API_KEY у файлі .env")

    ym = f"{year:04d}-{month:02d}"
    ydir = _year_dir(year)
    src_path = ydir / f"{ym}.json"
    out_path = ydir / f"{ym}.events.json"

    if not src_path.exists():
        print(f"[{ym}] Немає файлу {src_path.name} — пропускаю (спершу вивантаж місяць).")
        return None
    if out_path.exists() and not force and not keep_existing:
        print(f"[{ym}] Вже проаналізовано ({out_path.name}) — пропускаю (використай --force).")
        return out_path

    existing_data = None
    existing_events: list[dict] = []
    if keep_existing and out_path.exists():
        existing_data = json.loads(out_path.read_text(encoding="utf-8"))
        existing_events = list(existing_data.get("events") or [])
        print(f"[{ym}] Режим добору: зберігаю без змін {len(existing_events)} існуючих подій.")

    raw_data = json.loads(src_path.read_text(encoding="utf-8"))
    all_msgs: list[dict] = raw_data.get("messages") or []
    fwd_lookup = {m["id"]: m for m in all_msgs if m.get("forwarded")}
    msgs = [m for m in all_msgs if not m.get("forwarded")]

    print(
        f"[{ym}] Повідомлень усього: {len(all_msgs)}, після фільтрації репостів: {len(msgs)} "
        f"(відсіяно репостів: {len(fwd_lookup)})"
    )

    if not msgs:
        if keep_existing and existing_data is not None:
            print(f"[{ym}] Повідомлень немає, існуючий файл не змінено.")
            return out_path
        payload = {
            "year": year,
            "month": ym,
            "model": g.MODEL,
            "analyzed_at": datetime.now(g.TZ).isoformat(timespec="seconds"),
            "events": [],
        }
        _backup_events(year, ym)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[{ym}] Порожній місяць -> {out_path.name}")
        return out_path

    msg_by_id = {m["id"]: m for m in msgs}
    valid_ids = set(msg_by_id.keys())
    media_cache = g.load_media_cache()

    chunks = build_weekly_chunks(msgs, fwd_lookup, media_cache, g.CHUNK_CHARS)
    print(f"[{ym}] Модель: {g.MODEL} @ {g.OLLAMA_HOST}, чанків: {len(chunks)} (Vision вимкнено)")

    t0 = time.time()
    post_chunk = lambda obj: _validate_events_response(obj, valid_ids, msg_by_id)
    post_final = lambda obj: _validate_events_response(
        obj, valid_ids, msg_by_id, allow_empty=bool(existing_events)
    )
    existing_note = _existing_context_note(existing_events) if existing_events else ""

    if len(chunks) == 1:
        print(f"[{ym}] Аналіз місяця в один прохід ({len(chunks[0])} символів)...")
        sys_prompt = MONTH_DIRECT_SYSTEM_PROMPT.replace("{month}", ym) + existing_note
        parsed = g.ollama_json(
            sys_prompt, f"Переписка за {ym}:\n{chunks[0]}", MONTH_EVENTS_SCHEMA, post=post_final
        )
        final_events = parsed["events"]
    else:
        candidates = []
        for idx, chunk in enumerate(chunks, 1):
            print(f"[{ym}] Чанк {idx}/{len(chunks)} ({len(chunk)} символів)...")
            try:
                res = g.ollama_json(
                    CHUNK_SYSTEM_PROMPT,
                    f"Фрагмент {idx}/{len(chunks)} за {ym}:\n{chunk}",
                    MONTH_EVENTS_SCHEMA,
                    post=post_chunk,
                )
                candidates.extend(res["events"])
                print(f"  -> знайдено кандидатів: {len(res['events'])}")
            except Exception as exc:
                print(f"  ! помилка чанку {idx}/{len(chunks)}: {exc}")

        if not candidates:
            raise RuntimeError(f"[{ym}] Не вдалося виділити жодної події з чанків")

        print(f"[{ym}] Зведення {len(candidates)} кандидатів у фінальний список...")
        merge_sys = MONTH_MERGE_SYSTEM_PROMPT.replace("{month}", ym) + existing_note
        merge_user = "Кандидати по тижнях:\n" + json.dumps(candidates, ensure_ascii=False, indent=2)
        merged = g.ollama_json(merge_sys, merge_user, MONTH_EVENTS_SCHEMA, post=post_final)
        final_events = merged["events"]

    if existing_events:
        used_ids = {str(e.get("id") or "") for e in existing_events}
        next_idx = _next_event_index(existing_events, ym)
        added = []
        skipped_dup = 0
        for ev in final_events:
            if _is_duplicate_event(ev, existing_events) or _is_duplicate_event(ev, added):
                skipped_dup += 1
                continue
            ev_id = f"{ym}_evt_{next_idx:02d}"
            while ev_id in used_ids:
                next_idx += 1
                ev_id = f"{ym}_evt_{next_idx:02d}"
            used_ids.add(ev_id)
            next_idx += 1
            pack_exists = (ydir / "packs" / f"{ev_id}.json").exists()
            added.append(
                {
                    "id": ev_id,
                    "selected": False,
                    "title": ev["title"],
                    "summary": ev["summary"],
                    "date_range": ev["date_range"],
                    "participants": ev["participants"],
                    "message_ids": ev["message_ids"],
                    "packed": pack_exists,
                }
            )
        events_out = list(existing_events) + added
        payload = {
            **existing_data,
            "year": year,
            "month": ym,
            "model": g.MODEL,
            "analyzed_at": datetime.now(g.TZ).isoformat(timespec="seconds"),
            "events": events_out,
        }
        _backup_events(year, ym)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(
            f"[{ym}] Готово за {time.time() - t0:.1f} с: додано нових подій {len(added)} "
            f"(відсіяно дублів: {skipped_dup}, старих збережено без змін: {len(existing_events)}) -> {out_path.name}"
        )
        return out_path

    events_out = []
    for idx, ev in enumerate(final_events, 1):
        ev_id = f"{ym}_evt_{idx:02d}"
        pack_exists = (ydir / "packs" / f"{ev_id}.json").exists()
        events_out.append(
            {
                "id": ev_id,
                "selected": True,
                "title": ev["title"],
                "summary": ev["summary"],
                "date_range": ev["date_range"],
                "participants": ev["participants"],
                "message_ids": ev["message_ids"],
                "packed": pack_exists,
            }
        )

    payload = {
        "year": year,
        "month": ym,
        "model": g.MODEL,
        "analyzed_at": datetime.now(g.TZ).isoformat(timespec="seconds"),
        "events": events_out,
    }
    _backup_events(year, ym)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[{ym}] Готово за {time.time() - t0:.1f} с: подій {len(events_out)} -> {out_path.name}")
    return out_path


def regen_single_event(event: dict, pack_messages: list[dict], hint: str = "") -> dict:
    """Перегенерирует одно событие строго на основе сохранённого пакета сообщений."""
    if not g.OLLAMA_API_KEY:
        raise RuntimeError("Не задано OLLAMA_API_KEY у файлі .env")

    fwd_lookup = {m["id"]: m for m in pack_messages if m.get("forwarded")}
    non_fwd = [m for m in pack_messages if not m.get("forwarded")]
    if not non_fwd:
        raise ValueError("У пакеті події немає непересланих повідомлень для перегенерації")

    msg_by_id = {m["id"]: m for m in non_fwd}
    valid_ids = set(msg_by_id.keys())
    media_cache = g.load_media_cache()

    transcript = "\n".join(fmt_yearly_line(m, fwd_lookup, media_cache) for m in non_fwd)
    current_snapshot = {
        "title": event.get("title", ""),
        "summary": event.get("summary", ""),
        "date_range": event.get("date_range", ""),
        "participants": event.get("participants", []),
        "message_ids": event.get("message_ids", []),
    }

    user_prompt = (
        f"Поточна версія події:\n{json.dumps(current_snapshot, ensure_ascii=False, indent=2)}\n\n"
        f"Побажання редактора: {hint.strip() or 'немає, зроби текст яскравішим і точнішим'}\n\n"
        f"Локальний пакет повідомлень події:\n{transcript}"
    )

    def _validate_one(obj: dict) -> dict:
        ev = _normalize_event_item(obj, valid_ids, msg_by_id)
        if not ev:
            raise ValueError("Модель повернула порожній title або summary")
        if not ev["message_ids"]:
            ev["message_ids"] = [mid for mid in current_snapshot["message_ids"] if mid in valid_ids]
        return ev

    new_snapshot = g.ollama_json(REGEN_EVENT_SYSTEM_PROMPT, user_prompt, EVENT_ITEM_SCHEMA, post=_validate_one)
    return {"old": current_snapshot, "new": new_snapshot}


def parse_args():
    parser = argparse.ArgumentParser(description="ИИ-анализ месяцев года для видеоитогов.")
    parser.add_argument(
        "year",
        nargs="?",
        type=int,
        default=datetime.now(g.TZ).year,
        help="Год анализа (по умолчанию текущий)",
    )
    parser.add_argument(
        "month",
        nargs="?",
        type=int,
        choices=range(1, 13),
        help="Номер месяца (1-12). Если не указан — прогоняет все выгруженные месяцы.",
    )
    parser.add_argument("--force", action="store_true", help="Переанализировать уже готовые месяцы")
    parser.add_argument(
        "--keep-existing",
        action="store_true",
        help="Не менять существующие события в *.events.json, а только добавить новые найденные",
    )
    return parser.parse_args()


def main():
    args = parse_args()
    months = [args.month] if args.month else list(range(1, 13))
    for m in months:
        analyze_month(args.year, m, force=args.force, keep_existing=args.keep_existing)


if __name__ == "__main__":
    main()
