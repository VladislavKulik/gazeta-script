"""Перевірка випуску перед рендером: те, що легко пропустити очима в редакторі.

check(paper, chat) -> [{"level": "error"|"warn"|"info", "block": id блока схеми, "item": індекс|None, "text": ...}]
  error — газета зламається або буде порожнє місце;
  warn  — схоже на помилку моделі (цитати немає в чаті, фото не від героя статті, одне фото двічі);
  info  — дрібниці (порожній блок, дуже короткий текст).
"""

import re

QUOTE_RE = re.compile(r"«([^«»]{8,400})»")
WORD_RE = re.compile(r"[\w'’ʼ]+", re.UNICODE)


def _norm(text: str) -> str:
    t = (text or "").lower().replace("ё", "е").replace("’", "'").replace("ʼ", "'")
    return " ".join(WORD_RE.findall(t))


def _words(text: str) -> list[str]:
    return _norm(text).split()


def _name_stems(sender: str) -> list[str]:
    """Основи імені й прізвища для пошуку у відмінках: «Дорогань» → «дорога», «Пруса» знайде «прус»."""
    stems = []
    for w in (sender or "").split():
        w = w.lower()
        if len(w) >= 3:
            stems.append(w if len(w) <= 4 else w[: len(w) - 2])
    return stems


def quote_in_chat(quote: str, chat_norm: str, chat_msgs: list[set[str]]) -> bool:
    """Цитата є в чаті дослівно (з точністю до регістру/пунктуації) або майже вся — в одному повідомленні."""
    q = _norm(quote)
    if not q or q in chat_norm:
        return True
    qw = set(q.split())
    return any(len(qw & m) / len(qw) >= 0.8 for m in chat_msgs if m)


def check(paper: dict, chat: dict | None) -> list[dict]:
    out: list[dict] = []

    def add(level, block, item, text):
        out.append({"level": level, "block": block, "item": item, "text": text})

    c = paper.get("content") or {}
    chat = chat or {"messages": [], "media": {}}
    msgs = chat.get("messages") or []
    media = chat.get("media") or {}
    by_id = {m["id"]: m for m in msgs}
    own = [m for m in msgs if not m.get("forwarded") or m.get("fwd_kind") == "person"]
    # Де шукати цитати: кожне повідомлення, 2–3 поспіль ідучі репліки однієї людини (модель їх склеює),
    # і описи картинок (цитують текст зі скрінів)
    corpus = [m.get("text", "") for m in msgs]
    for i in range(len(msgs)):
        run = [msgs[i].get("text", "")]
        for j in range(i + 1, min(i + 3, len(msgs))):
            if msgs[j].get("sender") != msgs[i].get("sender"):
                break
            run.append(msgs[j].get("text", ""))
            corpus.append(" ".join(run))
    corpus += [v.get("description") or "" for v in media.values() if v]
    chat_norm = " | ".join(_norm(t) for t in corpus)
    chat_sets = [set(_words(t)) for t in corpus]
    senders = {m["sender"] for m in own if m.get("sender")}
    sender_of_media = {}
    for m in msgs:
        if m.get("media_id") and m["media_id"] not in sender_of_media:
            sender_of_media[m["media_id"]] = m["sender"]

    if not (c.get("tagline") or "").strip():
        add("info", "issue", None, "Немає підзаголовка випуску.")

    # ── новини: перша — головна (як у редакторі), далі статті ──
    news = ([c["headline"]] if isinstance(c.get("headline"), dict) else []) + [
        a for a in (c.get("articles") or []) if isinstance(a, dict)
    ]
    if not news:
        add("error", "news", None, "У випуску немає жодної новини.")
    seen_media: dict[str, int] = {}
    for i, a in enumerate(news):
        title = (a.get("title") or "").strip()
        label = f"«{title}»" if title else f"Новина {i + 1}"
        body = a.get("body") or ""
        words = len(_words(body))
        if not title:
            add("error", "news", i, f"{label}: порожній заголовок.")
        if not body.strip():
            add("error", "news", i, f"{label}: порожній текст.")
        elif words < 40:
            add("info", "news", i, f"{label}: лише {words} слів.")

        for q in QUOTE_RE.findall(body):
            if len(_words(q)) >= 3 and "…" not in q and "..." not in q and not quote_in_chat(q, chat_norm, chat_sets):
                add("warn", "news", i, f"{label}: цитати «{q[:70]}{'…' if len(q) > 70 else ''}» немає в чаті — можлива вигадка.")

        text_norm = _norm(" ".join([title, a.get("lead") or "", body]))
        for mid in a.get("media_ids") or []:
            if mid not in media:
                add("error", "news", i, f"{label}: ілюстрації {mid} немає у вивантаженні чату — у газеті буде порожнє місце.")
                continue
            if mid in seen_media and seen_media[mid] != i:
                add("warn", "news", i, f"{label}: це фото вже стоїть у новині {seen_media[mid] + 1}.")
            seen_media.setdefault(mid, i)
            who = sender_of_media.get(mid)
            if (
                who
                and media[mid].get("kind") == "photo"
                and not any(st in text_norm for st in _name_stems(who))
            ):
                add("warn", "news", i, f"{label}: фото надіслав {who}, але в тексті його не згадано — перевір, чи це те фото.")

    # ── цитати й діалог: повідомлення мають існувати ──
    for i, q in enumerate(c.get("quotes") or []):
        mid = q.get("message_id") if isinstance(q, dict) else None
        if mid and mid not in by_id:
            add("warn", "quotes", i, f"Цитата {i + 1}: повідомлення {mid} немає в чаті цього дня.")
    dlg = c.get("dialogue")
    if isinstance(dlg, dict):
        for i, m in enumerate(dlg.get("messages") or []):
            mid = m.get("message_id")
            if mid and mid not in by_id:
                add("warn", "dialogue", None, f"Діалог: репліки {mid} немає в чаті цього дня.")
                break

    hero = c.get("hero_of_day") or {}
    if isinstance(hero, dict) and hero.get("sender") and senders and hero["sender"] not in senders:
        add("warn", "hero", None, f"Герой дня «{hero['sender']}» не писав у чаті цього дня (ім'я має збігатися точно).")
    for key, block, name in (("short_news", "short", "«Коротко»"), ("jokes", "jokes", "«Анекдоти»")):
        if not [x for x in (c.get(key) or []) if str(x).strip()]:
            add("info", block, None, f"Блок {name} порожній.")
    return out
