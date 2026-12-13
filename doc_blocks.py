"""Документ статті з нового редактора (BlockNote, поле doc_blocks) → блоки для шаблону.

Редактор (editor-ui) зберігає статтю двічі: doc_blocks — повна структура (абзаци, підзаголовки, списки,
цитати, таблиці, роздільники, відео, медіа з чату просто в тексті), body — той самий текст у старому
форматі (абзаци, **жирний**, *курсив*). Старі шаблони й старі випуски працюють з body, як і раніше.

doc_flow(article, media_list) повертає список блоків для макроса doc_flow у src/template.html або None,
якщо doc_blocks немає чи вони застаріли (текст потім правили в старому редакторі / перегенерували —
тоді його звіряємо з body і беремо body).
"""

from __future__ import annotations

import re

from markupsafe import Markup, escape

_LINK_OK = re.compile(r"^(https?://|mailto:)", re.I)


# ── inline-вміст BlockNote: [{type: text, text, styles}, {type: link, href, content}] ──
def _styled(n: dict) -> str:
    html = str(escape(n.get("text") or "")).replace("\n", "<br>")
    st = n.get("styles") or {}
    if st.get("code"):
        html = f"<code>{html}</code>"
    if st.get("strike"):
        html = f"<s>{html}</s>"
    if st.get("underline"):
        html = f"<u>{html}</u>"
    if st.get("italic"):
        html = f"<em>{html}</em>"
    if st.get("bold"):
        html = f"<strong>{html}</strong>"
    return html


def inline_html(content) -> Markup:
    if isinstance(content, str):
        return Markup(escape(content))
    out = []
    for n in content or []:
        if not isinstance(n, dict):
            continue
        if n.get("type") == "link":
            inner = "".join(_styled(x) for x in n.get("content") or [] if isinstance(x, dict))
            href = str(n.get("href") or "")
            out.append(f'<a href="{escape(href)}" target="_blank" rel="noopener">{inner}</a>' if _LINK_OK.match(href) else inner)
        else:
            out.append(_styled(n))
    return Markup("".join(out))


def _md(content) -> str:
    """Те саме, що inlineToMd у редакторі: для звірки з body."""
    if isinstance(content, str):
        return content
    out = []
    for n in content or []:
        if not isinstance(n, dict):
            continue
        if n.get("type") == "link":
            out.append(f"[{_md(n.get('content'))}]({n.get('href') or ''})")
            continue
        t = n.get("text") or ""
        st = n.get("styles") or {}
        if t.strip():
            m = re.match(r"^(\s*)([\s\S]*?)(\s*)$", t)
            lead, core, trail = m.group(1), m.group(2), m.group(3)
            if st.get("italic"):
                core = f"*{core}*"
            if st.get("bold"):
                core = f"**{core}**"
            t = lead + core + trail
        out.append(t)
    return "".join(out)


def _rows(table) -> list[list]:
    rows = (table or {}).get("rows") or [] if isinstance(table, dict) else []
    return [[c if isinstance(c, list) else (c or {}).get("content") or [] for c in (r or {}).get("cells") or []] for r in rows]


def doc_text(blocks: list) -> str:
    """Порт docToText з editor-ui/src/editor/convert.ts — плоский текст документа в форматі body."""
    parts: list[str] = []
    n = 0

    def walk(bs, depth=0):
        nonlocal n
        for b in bs or []:
            if not isinstance(b, dict):
                continue
            t = b.get("type")
            if t != "numberedListItem" and not depth:
                n = 0
            if t in ("paragraph", "heading"):
                s = _md(b.get("content")).strip()
                if s:
                    parts.append(s)
            elif t == "quote":
                s = _md(b.get("content")).strip()
                if s:
                    parts.append(s if re.match(r"^«.*»$", s, re.S) else f"«{s}»")
            elif t == "bulletListItem":
                parts.append("• " + _md(b.get("content")).strip())
            elif t == "numberedListItem":
                n += 1
                parts.append(f"{n}. " + _md(b.get("content")).strip())
            elif t == "table":
                parts.append("\n".join(" | ".join(_md(c) for c in r) for r in _rows(b.get("content"))))
            elif t == "embed" and (b.get("props") or {}).get("url"):
                parts.append(str(b["props"]["url"]))
            if b.get("children"):
                walk(b["children"], depth + 1)

    walk(blocks)
    return re.sub(r"\n\n(?=(• |\d+\. ))", "\n", "\n\n".join(parts))


def _norm(s: str) -> str:
    return " ".join(str(s or "").split())


def embed_src(url: str) -> str | None:
    u = (url or "").strip()
    m = re.search(r"(?:youtube\.com/(?:watch\?(?:.*&)?v=|shorts/|embed/)|youtu\.be/)([\w-]{11})", u)
    if m:
        return f"https://www.youtube-nocookie.com/embed/{m.group(1)}"
    m = re.search(r"vimeo\.com/(?:video/)?(\d+)", u)
    if m:
        return f"https://player.vimeo.com/video/{m.group(1)}"
    m = re.search(r"coub\.com/view/(\w+)", u)
    if m:
        return f"https://coub.com/embed/{m.group(1)}"
    return None


def doc_flow(article: dict, media_list: list[dict]) -> list[dict] | None:
    """Блоки для шаблону: p / h / ul / ol / quote / table / hr / embed / media. None — показати body як раніше."""
    blocks = article.get("doc_blocks") if isinstance(article, dict) else None
    if not isinstance(blocks, list) or not blocks:
        return None
    body = article.get("body") or ""
    if body.strip() and _norm(doc_text(blocks)) != _norm(body):
        return None  # doc_blocks застаріли — правдою лишається body
    by_id = {e["id"]: e["m"] for e in media_list or []}
    out: list[dict] = []

    def items(bs, kind):
        return [{"html": inline_html(b.get("content")), "children": items([c for c in b.get("children") or [] if c.get("type") == kind], kind)}
                for b in bs]

    i = 0
    while i < len(blocks):
        b = blocks[i] if isinstance(blocks[i], dict) else {}
        t = b.get("type")
        props = b.get("props") or {}
        if t == "paragraph":
            html = inline_html(b.get("content"))
            if str(html).strip():
                out.append({"type": "p", "html": html})
        elif t == "heading":
            if int(props.get("level") or 2) > 1:  # H1 — заголовок статті, він уже над текстом
                out.append({"type": "h", "level": 2 if int(props.get("level") or 2) <= 2 else 3, "html": inline_html(b.get("content"))})
        elif t in ("bulletListItem", "numberedListItem"):
            run = []
            while i < len(blocks) and isinstance(blocks[i], dict) and blocks[i].get("type") == t:
                run.append(blocks[i])
                i += 1
            out.append({"type": "ol" if t == "numberedListItem" else "ul", "items": items(run, t)})
            continue
        elif t == "quote":
            out.append({"type": "quote", "html": inline_html(b.get("content"))})
        elif t == "table":
            c = b.get("content") if isinstance(b.get("content"), dict) else {}
            rows = [[inline_html(cell) for cell in r] for r in _rows(c)]
            if rows:
                out.append({"type": "table", "rows": rows, "head": int(c.get("headerRows") or 0)})
        elif t == "divider":
            out.append({"type": "hr"})
        elif t == "embed" and props.get("url"):
            out.append({"type": "embed", "url": props["url"], "src": embed_src(props["url"]), "caption": props.get("caption") or ""})
        elif t == "chatMedia":
            mid = props.get("media_id")
            if mid and mid in by_id:
                out.append({"type": "media", "id": mid, "m": by_id[mid], "caption": props.get("caption") or ""})
        i += 1
    return out
