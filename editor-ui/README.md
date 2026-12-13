# editor-ui — редактор газети (React)

Vite + React + TypeScript + Tailwind CSS 4 + shadcn/ui + Zustand + BlockNote.
Замінює старий редактор `src/editor/` (той лишається як запасний: `EDITOR_LEGACY=1`).

## Запуск

```bash
cd editor-ui
npm install          # один раз
npm run build        # збирає dist/ — його відкриває python editor.py
```

`python editor.py` відкриває `editor-ui/dist/index.html` через вбудований сервер pywebview
(`http_server=True`, бо ES-модулі не вантажаться з `file://`).

### Розробка з HMR

```bash
npm run dev                      # Vite на http://localhost:5173
EDITOR_DEV=1 python editor.py    # вікно pywebview зі справжнім pywebview.api
# PowerShell: $env:EDITOR_DEV=1; python editor.py
```

### Без Python (мок)

`npm run dev` і відкрити http://localhost:5173 у браузері — тестові дані з `src/api/fixtures/`.
Для зібраної версії: `npm run preview` і додати `?mock` до адреси.
Усередині pywebview мок не вмикається ніколи.

## Структура

```
src/
  api/            типи й обгортка над window.pywebview.api, мок і фікстури
  store/editor.ts єдиний Zustand-стор: випуск, дерево, екрани, чат, перевірка, журнал, автозбереження
  lib/            шляхи в JSON, розділи газети (= SECTIONS у render.py), текст, медіа
  components/
    ui/           примітиви shadcn/ui
    launcher/     список / календар випусків, «Новий випуск»
    workspace/    топбар, дерево, центральна колонка, права панель, журнал кроків
    screens/      екрани розділів: списки, новина, цитата, «Коротко», доп. блоки, Випуск, Герой, Діалог, Слово, raw JSON
    modals/       вибір повідомлень, перегенерація, стаття з фрагмента
  editor/         BlockNote: схема, блоки chatMedia і embed, DocEditor, конвертер форматів
```

## Формат документа статті

Завантаження: `doc_blocks` (BlockNote) → `body_blocks` (Editor.js) → `body` (рядок). Застарілі блоки
(текст правили в старому редакторі чи перегенерували) відкидаються: їхній текст звіряється з `body`.
Першим блоком — H1 із `title`; медіа з `media_ids`, яких немає в тексті, додаються блоками `chatMedia`.

Збереження: `title` ← перший H1; `lead` ← перший абзац (~150 символів); `body` ← текст у старому форматі
(абзаци, `**жирний**`, `*курсив*`, цитати «…»); `media_ids` ← блоки `chatMedia` (перший — обкладинка);
`doc_blocks` ← BlockNote; `body_blocks` ← те саме у форматі Editor.js. Відкриття екрана файл не змінює.

## Міст із Python

- `window.EDITOR.log(line)` / `window.EDITOR.done(step, rc)` — журнал кроків export / generate / render, пише прямо в стор.
- `window.EDITOR.pending()` — editor.py викликає під час закриття вікна й сам дописує незбережений випуск.
- Перед зміною екрана, виходом у лаунчер і на `beforeunload` автозбереження скидається одразу (`flush`).
