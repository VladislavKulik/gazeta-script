"""Завантажує Editor.js і плагіни в src/editor/vendor/, щоб редактор працював без інтернету.

    python tools/fetch_editorjs.py

Версії мають збігатися з EDITOR_LIBS у src/editor/editor.js.
Редактор спершу шукає файли тут, а якщо їх немає — бере з CDN jsDelivr.
"""

import sys
import urllib.request
from pathlib import Path

LIBS = {
    "editorjs": "@editorjs/editorjs@2.30.7",
    "header": "@editorjs/header@2.8.8",
    "list": "@editorjs/list@2.0.5",
    "quote": "@editorjs/quote@2.7.6",
    "table": "@editorjs/table@2.4.3",
    "embed": "@editorjs/embed@2.7.6",
    "delimiter": "@editorjs/delimiter@1.4.2",
}

VENDOR = Path(__file__).resolve().parent.parent / "src" / "editor" / "vendor"


def main() -> int:
    VENDOR.mkdir(parents=True, exist_ok=True)
    failed = []
    for name, pkg in LIBS.items():
        url = f"https://cdn.jsdelivr.net/npm/{pkg}"
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                data = r.read()
            if len(data) < 500:
                raise ValueError(f"підозріло малий файл ({len(data)} байт)")
            (VENDOR / f"{name}.js").write_bytes(data)
            print(f"  ✓ {name:<10} {pkg:<28} {len(data) // 1024} КБ")
        except Exception as e:  # noqa: BLE001
            failed.append(name)
            print(f"  ✗ {name:<10} {pkg:<28} {e}")
    print(f"\nГотово: {VENDOR}" if not failed else f"\nНе вдалося: {', '.join(failed)}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
