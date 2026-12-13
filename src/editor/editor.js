// DOM append()/replaceChildren() turn null into the visible text "null" — skip empty values everywhere
for (const fn of ['append', 'replaceChildren']) {
  const orig = Element.prototype[fn];
  Element.prototype[fn] = function (...a) { return orig.apply(this, a.filter(x => x != null && x !== false)); };
}
// ── EDITOR.JS LOADER: local copy in vendor/ first (python tools/fetch_editorjs.py), CDN as fallback ──
const EDITOR_LIBS = [
  ['editorjs', '@editorjs/editorjs@2.30.7'],
  ['header', '@editorjs/header@2.8.8'],
  ['list', '@editorjs/list@2.0.5'],
  ['quote', '@editorjs/quote@2.7.6'],
  ['table', '@editorjs/table@2.4.3'],
  ['embed', '@editorjs/embed@2.7.6'],
  ['delimiter', '@editorjs/delimiter@1.4.2']
];
const loadScript = (src, ms = 8000) => new Promise((ok, fail) => {
  const sc = document.createElement('script');
  const t = setTimeout(() => { sc.remove(); fail(new Error('timeout')); }, ms);
  sc.src = src;
  sc.onload = () => { clearTimeout(t); ok(); };
  sc.onerror = () => { clearTimeout(t); sc.remove(); fail(new Error('load error')); };
  document.head.appendChild(sc);
});
const LIB_SOURCE = {};
const libsReady = (async () => {
  for (const [name, pkg] of EDITOR_LIBS) {
    try { await loadScript(`vendor/${name}.js`, 4000); LIB_SOURCE[name] = 'local'; continue; } catch {}
    try { await loadScript(`https://cdn.jsdelivr.net/npm/${pkg}`); LIB_SOURCE[name] = 'cdn'; } catch { LIB_SOURCE[name] = 'missing'; }
    if (name === 'editorjs' && LIB_SOURCE[name] === 'missing') break; // no core → plugins are useless
  }
  return LIB_SOURCE;
})();

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};
const api = () => window.pywebview?.api;
const getIn = (o, p) => p ? p.split('.').filter(Boolean).reduce((a, k) => (a == null ? a : a[k]), o) : o;
const setIn = (o, p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((a, k) => (a[k] ??= {}), o)[last] = v; };
const join = (a, b) => (a ? a + '.' + b : b);
const plain = s => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const localISO = (t = new Date()) => new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtShort = d => new Date(d + 'T12:00').toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'long' });
const fmtDate = d => new Date(d + 'T12:00').toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const quoteOf = m => String(m?.text || '').replace(/^\[[^\]]*\]\s*/, '').trim();
// Drag handle — the same «dots six» icon Editor.js uses for its block handle
const GRIP_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.6"><path d="M9.41 7.3h-.01M14.6 7.3h-.01M9.31 12h-.01M14.6 12h-.01M9.41 16.7h-.01M14.6 16.7h-.01"/></svg>';
const gripEl = (attrs = {}) => {
  const g = el('span', { class: 'grip', title: 'Перетягніть або Alt+↑/↓', 'aria-hidden': 'true', ...attrs });
  g.innerHTML = GRIP_SVG;
  return g;
};
const DOTS_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
const svgBtn = (attrs, svg) => { const b = el('button', attrs); b.innerHTML = svg; return b; };
// Make a non-button element keyboard-operable (Enter / Space = click)
const kbClick = node => {
  node.tabIndex = 0;
  node.addEventListener('keydown', e => {
    if (e.target !== node) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); node.click(); }
  });
  return node;
};
const autoGrow = t => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
const shorten = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

// Styled confirm dialog (replaces native confirm())
function askConfirm(title, text, okLabel = 'Так', danger = false) {
  return new Promise(res => {
    const d = $('#cdlg'); let v = false;
    const ok = el('button', { class: danger ? 'btn-danger' : 'btn-primary', onclick: () => { v = true; d.close(); } }, okLabel);
    d.replaceChildren(el('h3', {}, title), el('p', { class: 'dlg-hint' }, text),
      el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Скасувати'), ok));
    d.onclose = () => res(v);
    d.showModal(); ok.focus();
  });
}

// ── STATE ──
let S = null, P = null, date = null, blocks = [], DS = [], MSG = [], MSGMAP = new Map(), SENDERS = [], CHECK = [];
let dirty = false, saveTimer = null, chkTimer = null, running = null, chain = null, activeEditor = null;
let mediaCache = {};
let state = {
  screen: 'launcher',
  issueMode: 'list',
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(),
  calInit: false,
  view: 'news',
  rtab: 'chat',
  pickingQuoteIdx: null,
  expanded: { news: true, quotes: false, short: false, jokes: false, custom: false }
};
const CS = { q: '', media: false, noreply: false, sel: new Map(), limit: 300 };

const CHEV_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>`;

// ── STATUS & AUTOSAVE ──
function setStatus(s) {
  const e = $('#st'); if (!e) return;
  e.dataset.s = s;
  e.textContent = { saved: 'Збережено', dirty: 'Зміни…', saving: 'Зберігаю…', err: 'Не збережено!', '': '' }[s] || '';
}
function touch() {
  dirty = true; setStatus('dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(), 1500);
}
function toast(msg, action, cb) {
  const t = el('div', { class: 'toast' }, msg, action ? el('button', { onclick: () => { cb(); t.remove(); } }, action) : null);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), action ? 6500 : 2600);
}
async function save() {
  if (!P || !api()) return true;
  clearTimeout(saveTimer); setStatus('saving');
  const r = await api().save(date, P);
  if (r?.ok) {
    dirty = false; setStatus('saved');
    clearTimeout(chkTimer); chkTimer = setTimeout(refreshCheck, 400);
    return true;
  }
  setStatus('err'); return false;
}

// ── POPUP MENU ──
let menuEl = null, menuAnchor = null;
function closeMenu() {
  menuEl?.remove(); menuEl = null;
  menuAnchor?.classList.remove('is-open'); menuAnchor?.setAttribute('aria-expanded', 'false'); menuAnchor = null;
  $('#moremenu').hidden = true;
  $('#morebtn').classList.remove('is-open'); $('#morebtn').setAttribute('aria-expanded', 'false');
}
// items: array, or a function returning one (then items with keep:true re-render the open menu instead of closing it).
// Item: '-' separator | { section } label | { label, run, note, danger, disabled, checked (true/false → check mark), keep }
function popMenu(anchor, items) {
  if (menuAnchor === anchor) return closeMenu(); // second click on the same anchor closes it
  closeMenu();
  menuAnchor = anchor;
  anchor.classList.add('is-open'); anchor.setAttribute('aria-expanded', 'true');
  const r = anchor.getBoundingClientRect();
  const list = () => (typeof items === 'function' ? items() : items).filter(Boolean);
  const paint = () => menuEl.replaceChildren(...list().map(it => {
    if (it === '-') return el('hr');
    if (it.section) return el('div', { class: 'lbl' }, it.section);
    const isCheck = typeof it.checked === 'boolean';
    return el('button', {
      class: it.danger ? 'danger' : '', disabled: !!it.disabled,
      role: isCheck ? 'menuitemcheckbox' : 'menuitem', 'aria-checked': isCheck ? String(it.checked) : null,
      onclick: e => {
        e.stopPropagation();
        if (it.keep && typeof items === 'function') { it.run(); paint(); }
        else { closeMenu(); it.run(); }
      }
    },
      isCheck ? el('span', { class: 'mi-check', 'aria-hidden': 'true' }, it.checked ? '✓' : '') : null,
      it.label, it.note ? el('small', {}, it.note) : null);
  }));
  menuEl = el('div', {
    class: 'menu', role: 'menu',
    style: `top:${r.bottom + 4}px;left:${Math.max(8, Math.min(innerWidth - 250, r.right - 232))}px`
  });
  paint();
  // inside a modal <dialog> the menu must live in the dialog, otherwise the top layer hides it
  (anchor.closest('dialog') || document.body).append(menuEl);
}

// Filter button: funnel icon 30×30 + counter of active filters
const FILTER_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/></svg>';
function filterBtn(activeCount, title, onclick) {
  const b = el('button', {
    class: 'icon-btn filter-btn' + (activeCount ? ' is-active' : ''), 'data-menu-anchor': true,
    title: activeCount ? `${title}: активних ${activeCount}` : title, 'aria-label': title, 'aria-haspopup': 'menu', onclick
  });
  b.innerHTML = FILTER_SVG;
  if (activeCount) b.append(el('span', { class: 'filter-count', 'aria-hidden': 'true' }, String(activeCount)));
  return b;
}
addEventListener('mousedown', e => { if (!e.target.closest('.menu') && !e.target.closest('[data-menu-anchor]')) closeMenu(); });

// ── CUSTOM EDITOR.JS TOOL (ChatMedia) ──

class ChatMediaTool {
  static get toolbox() {
    return {
      title: 'Медіа з чату',
      icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>'
    };
  }
  constructor({ data, api: edApi, block }) {
    this.data = { media_id: data?.media_id || null, caption: data?.caption || '' };
    this.edApi = edApi;
    this.block = block;
  }
  // Editor.js does not see <input>.value changes or our own data changes — notify it explicitly
  changed() {
    if (this.block?.dispatchChange) this.block.dispatchChange();
    else touch();
  }
  render() {
    this.wrap = el('div', { class: 'chat-media-block' });
    this.wrap.addEventListener('dragover', e => {
      if (e.dataTransfer.types.includes('application/x-msg')) { e.preventDefault(); this.wrap.classList.add('dragover'); }
    });
    this.wrap.addEventListener('dragleave', () => this.wrap.classList.remove('dragover'));
    this.wrap.addEventListener('drop', e => {
      e.preventDefault(); this.wrap.classList.remove('dragover');
      const m = MSGMAP.get(+e.dataTransfer.getData('application/x-msg'));
      if (m?.media_id) { this.data.media_id = m.media_id; this.paint(); this.changed(); }
    });
    this.paint();
    return this.wrap;
  }
  paint() {
    this.wrap.replaceChildren();
    this.wrap.dataset.media = this.data.media_id || '';
    if (!this.data.media_id) {
      const btn = el('div', {
        class: 'chat-media-empty',
        onclick: () => pickMessages({ media: true }, ([m]) => {
          if (m?.media_id) { this.data.media_id = m.media_id; this.paint(); this.changed(); }
        })
      }, '+ Обрати фото / відео з чату (або перетягніть сюди)');
      this.wrap.append(btn);
      return;
    }
    const prev = el('div', { class: 'chat-media-preview' }, el('small', { class: 'muted' }, 'Завантаження медіа…'));
    getMedia(this.data.media_id).then(m => { prev.replaceChildren(mediaEl(m)); });
    const cap = el('input', {
      type: 'text', class: 'chat-media-cap', placeholder: 'Підпис до медіа (необов\'язково)…',
      value: this.data.caption || '', oninput: e => { this.data.caption = e.target.value; this.changed(); }
    });
    const chg = el('button', {
      type: 'button', class: 'btn-ghost subtle sm',
      onclick: () => pickMessages({ media: true }, ([m]) => {
        if (m?.media_id) { this.data.media_id = m.media_id; this.paint(); this.changed(); }
      })
    }, 'Замінити медіа');
    this.wrap.append(prev, cap, chg);
  }
  save() { return { media_id: this.data.media_id, caption: this.data.caption }; }
}

// ── ARTICLE TITLE & LEAD — fixed first two blocks of a news document ──
// No `toolbox` → they never appear in «+»; plain text only; Enter / Backspace / paste are handled here so
// Editor.js does not split, merge or delete them. If one is removed anyway, renderNewsItem puts it back.
class ArticleTextTool {
  static get isReadOnlySupported() { return true; }
  static get sanitize() { return { text: {} }; }
  constructor({ data, api: edApi, block }) { this.text = data?.text || ''; this.edApi = edApi; this.block = block; }
  render() {
    const n = this.node = el(this.constructor.tag, {
      class: this.constructor.cls, contenteditable: 'true', spellcheck: 'true',
      'data-placeholder': this.constructor.placeholder, 'aria-label': this.constructor.label
    });
    n.textContent = this.text;
    const idx = () => this.edApi.blocks.getBlockIndex?.(this.block.id) ?? this.edApi.blocks.getCurrentBlockIndex();
    n.addEventListener('input', () => { if (!n.textContent.trim()) n.replaceChildren(); });
    n.addEventListener('keydown', e => {
      const sel = getSelection(), atStart = sel.isCollapsed && sel.anchorOffset === 0 &&
        (sel.anchorNode === n || sel.anchorNode === n.firstChild);
      if (e.key === 'Enter') {
        // Enter moves to the next block instead of creating a new one
        e.preventDefault(); e.stopPropagation();
        this.edApi.caret.setToBlock(idx() + 1, 'start');
      } else if (e.key === 'Backspace' && atStart) {
        e.preventDefault(); e.stopPropagation();
        if (idx() > 0) this.edApi.caret.setToBlock(idx() - 1, 'end');
      } else if (e.key === 'Tab') {
        e.stopPropagation();
      }
    });
    n.addEventListener('paste', e => {
      // single line of plain text, never new blocks
      e.preventDefault(); e.stopPropagation();
      const t = (e.clipboardData?.getData('text/plain') || '').replace(/\s+/g, ' ').trim();
      document.execCommand('insertText', false, t);
    });
    return n;
  }
  save(n) { return { text: n.textContent.replace(/\s+/g, ' ').trim() }; }
}
class ArticleTitleTool extends ArticleTextTool {
  static tag = 'h1'; static cls = 'article-title'; static placeholder = 'Заголовок новини'; static label = 'Заголовок';
}
class ArticleLeadTool extends ArticleTextTool {
  static tag = 'p'; static cls = 'article-lead'; static placeholder = 'Короткий лід (тизер)…'; static label = 'Лід';
}

// ── EDITOR.JS SERIALIZATION HELPERS ──
const mdToInlineHtml = s => esc(s || '')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)/g, '<i>$1</i>');

const inlineHtmlToMd = html => {
  const tmp = el('div'); tmp.innerHTML = html || '';
  const walk = n => {
    if (n.nodeType === 3) return n.nodeValue.replace(/\u00a0/g, ' ');
    if (n.nodeName === 'BR') return '\n';
    const inner = [...n.childNodes].map(walk).join('');
    if (/^(B|STRONG)$/.test(n.nodeName)) return inner.trim() ? `**${inner}**` : inner;
    if (/^(I|EM)$/.test(n.nodeName)) return inner.trim() ? `*${inner}*` : inner;
    if (n.nodeName === 'A') return `[${inner}](${n.getAttribute('href') || ''})`;
    return inner;
  };
  return walk(tmp).trim();
};

function textToBlocks(text) {
  const parts = String(text || '').split(/\n+/).map(p => p.trim()).filter(Boolean);
  if (!parts.length) return [{ type: 'paragraph', data: { text: '' } }];
  return parts.map(p => ({ type: 'paragraph', data: { text: mdToInlineHtml(p) } }));
}

function blocksToText(blks) {
  return (blks || []).map(b => {
    if (b.type === 'paragraph') return inlineHtmlToMd(b.data?.text || '');
    if (b.type === 'header') return inlineHtmlToMd(b.data?.text || '');
    if (b.type === 'quote') return `«${inlineHtmlToMd(b.data?.text || '')}»`;
    if (b.type === 'list') {
      const items = b.data?.items || [];
      return items.map((it, idx) => {
        const txt = typeof it === 'string' ? it : (it.content || '');
        return (b.data?.style === 'ordered' ? `${idx + 1}. ` : '• ') + inlineHtmlToMd(txt);
      }).join('\n');
    }
    if (b.type === 'table') {
      return (b.data?.content || []).map(row => row.map(inlineHtmlToMd).join(' | ')).join('\n');
    }
    if (b.type === 'embed') return b.data?.source || b.data?.embed || '';
    return '';
  }).filter(Boolean).join('\n\n');
}

// Ukrainian UI for Editor.js (popover, toolbox, block tunes, plugins)
const EDITOR_I18N = {
  messages: {
    ui: {
      blockTunes: { toggler: { 'Click to tune': 'Налаштування блока', 'or drag to move': 'або перетягніть' } },
      inlineToolbar: { converter: { 'Convert to': 'Перетворити на' } },
      toolbar: { toolbox: { Add: 'Додати блок' } },
      popover: { Filter: 'Пошук', 'Nothing found': 'Нічого не знайдено', 'Convert to': 'Перетворити на' }
    },
    toolNames: {
      Text: 'Абзац', Heading: 'Підзаголовок', List: 'Список', 'Unordered List': 'Маркований список',
      'Ordered List': 'Нумерований список', Checklist: 'Чекліст', Quote: 'Цитата', Delimiter: 'Роздільник',
      Table: 'Таблиця', Link: 'Посилання', Bold: 'Жирний', Italic: 'Курсив', Embed: 'Вбудоване відео'
    },
    tools: {
      header: { 'Heading 1': 'Заголовок 1', 'Heading 2': 'Підзаголовок', 'Heading 3': 'Малий підзаголовок' },
      paragraph: { 'Enter something': 'Введіть текст' },
      list: { Ordered: 'Нумерований', Unordered: 'Маркований', Checklist: 'Чекліст', 'Start with': 'Почати з', 'Counter type': 'Тип нумерації' },
      quote: { 'Align Left': 'Ліворуч', 'Align Center': 'По центру' },
      table: { 'With headings': 'З заголовками', 'Without headings': 'Без заголовків', 'Add row above': 'Рядок вище', 'Add row below': 'Рядок нижче', 'Delete row': 'Видалити рядок', 'Add column to left': 'Стовпець ліворуч', 'Add column to right': 'Стовпець праворуч', 'Delete column': 'Видалити стовпець' },
      link: { 'Add a link': 'Вставте посилання' },
      stub: { 'The block can not be displayed correctly.': 'Цей блок не вдається показати.' },
      convertTo: { 'Convert to': 'Перетворити на' }
    },
    blockTunes: {
      delete: { Delete: 'Видалити', 'Click to delete': 'Натисніть ще раз, щоб видалити' },
      moveUp: { 'Move up': 'Вище' },
      moveDown: { 'Move down': 'Нижче' }
    }
  }
};

// Flush the debounced change before destroying, otherwise edits made <220 ms before switching are lost
async function destroyActiveEditor() {
  const ae = activeEditor;
  activeEditor = null;
  if (!ae?.instance) return;
  try { await ae.flush?.(); } catch {}
  try { await ae.instance.isReady; ae.instance.destroy(); } catch {}
}

// rich=false → only paragraphs + bold/italic: for fields stored as plain text (formatting would be lost)
// extraTools — document-specific block types (article title / lead); onReady(ed) — after the first render
function mountEditorJS(holder, initialBlocks, onChange, { allowMedia = true, rich = true, autofocus = false, extraTools = null, onReady = null } = {}) {
  const af = autofocus || !!state.autofocus; state.autofocus = false;
  if (!window.EditorJS) {
    const ta = el('textarea', { class: 'clean-area ed-fallback', placeholder: 'Editor.js не завантажився — звичайний текст. Порожній рядок = новий абзац.' });
    ta.value = blocksToText(initialBlocks);
    ta.addEventListener('input', () => onChange(textToBlocks(ta.value)));
    holder.append(ta);
    requestAnimationFrame(() => autoGrow(ta));
    ta.addEventListener('input', () => autoGrow(ta));
    return;
  }
  const tools = {};
  if (rich) {
    // H1 is reserved for the title field above the editor
    if (window.Header) tools.header = { class: Header, inlineToolbar: true, config: { levels: [2, 3], defaultLevel: 2, placeholder: 'Підзаголовок' } };
    if (window.EditorjsList || window.List) tools.list = { class: window.EditorjsList || window.List, inlineToolbar: true, config: { defaultStyle: 'unordered' } };
    if (window.Quote) tools.quote = { class: Quote, inlineToolbar: true, config: { quotePlaceholder: 'Текст цитати', captionPlaceholder: 'Хто сказав' } };
    if (window.Table) tools.table = { class: Table, inlineToolbar: true };
    if (window.Embed) tools.embed = { class: Embed, config: { services: { youtube: true, twitter: true, instagram: true } } };
    if (window.Delimiter) tools.delimiter = Delimiter;
    if (allowMedia) tools.chatMedia = ChatMediaTool;
  }
  if (extraTools) Object.assign(tools, extraTools);

  let changeTimer = null, baseline = null, ready = false;
  const emit = async () => {
    clearTimeout(changeTimer); changeTimer = null;
    const out = await ed.save();
    const blks = out.blocks || [];
    // Some plugins (table, list) fire onChange while rendering — ignore changes that change nothing
    const sig = JSON.stringify(blks.map(b => [b.type, b.data]));
    if (sig === baseline) return;
    baseline = sig;
    onChange(blks);
  };
  const ed = new EditorJS({
    holder,
    placeholder: rich ? 'Пишіть текст або натисніть «/», щоб додати блок…' : 'Пишіть текст…',
    tools,
    i18n: EDITOR_I18N,
    minHeight: 80,
    autofocus: af,
    inlineToolbar: rich ? true : ['bold', 'italic'],
    data: { blocks: initialBlocks },
    onReady: async () => {
      try { const out = await ed.save(); baseline = JSON.stringify((out.blocks || []).map(b => [b.type, b.data])); } catch {}
      ready = true;
      onReady?.(ed);
    },
    onChange: () => {
      if (!ready) return;
      clearTimeout(changeTimer);
      changeTimer = setTimeout(() => emit().catch(() => {}), 220);
    }
  });
  // Empty space of the host (below the last block) behaves like part of the text
  holder.addEventListener('mousedown', e => {
    if (e.target !== holder) return;
    e.preventDefault();
    try { ed.caret.setToLastBlock('end'); } catch {}
  });
  activeEditor = {
    instance: ed, allowMedia: allowMedia && rich, holder,
    flush: () => (changeTimer ? emit() : null)
  };
}

// Title / lead fields that live outside Editor.js so they cannot be deleted or converted
function titleField(value, placeholder, onInput, cls = 'title-input') {
  const t = el('textarea', { class: cls, rows: '1', placeholder, spellcheck: 'true' });
  t.value = value || '';
  t.addEventListener('input', () => { if (cls === 'title-input') t.value = t.value.replace(/\n/g, ' '); autoGrow(t); onInput(t.value); });
  t.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const next = t.parentElement?.querySelector(`.${cls} ~ .lead-input, .${cls} ~ .editorjs-host [contenteditable]`);
      next?.focus();
    }
  });
  requestAnimationFrame(() => autoGrow(t));
  return t;
}

// Delete list item with undo (one behaviour for every list)
function removeItem(b, arr, i) {
  const snap = [...arr]; arr.splice(i, 1); saveList(b, arr); openView(b.id);
  toast('Видалено', 'Скасувати', () => { arr.splice(0, arr.length, ...snap); saveList(b, arr); openView(`${b.id}::${i}`); });
}
const deleteBtn = onclick => el('button', { class: 'btn-ghost danger', onclick }, 'Видалити');

// ── BLOCKS & DATA HELPERS ──
function buildBlocks() {
  const covered = new Set();
  for (const b of S.blocks) {
    covered.add(b.path);
    if (b.head) covered.add(b.head);
    (b.fields || []).forEach(f => covered.add(join(b.path, f.key)));
  }
  const skip = new Set(['date', 'model', 'generated_at', 'content', ...EDITOR_KEYS]); // EDITOR_KEYS — налаштування з розділу «Випуск»
  const extra = [];
  const add = p => {
    if (covered.has(p)) return;
    if (p === 'word') extra.push({ id: 'word', title: 'Слово дня', path: 'word', special: 'word' });
    else extra.push({ id: 'raw:' + p, title: 'Дані «' + p.replace(/^content\./, '') + '»', path: p, raw: true });
  };
  Object.keys(P).filter(k => !skip.has(k)).forEach(add);
  Object.keys(P.content || {}).forEach(k => add('content.' + k));
  blocks = [...S.blocks, ...extra];
}

function itemsOf(b) {
  if (!P || !b) return [];
  if (b.head) return [getIn(P, b.head), ...(getIn(P, b.path) || [])].filter(Boolean);
  const v = getIn(P, b.path);
  return Array.isArray(v) ? v : [];
}

function commitHead(b, arr) {
  const oldH = getIn(P, b.head);
  arr.forEach((it, i) => {
    if (i === 0) {
      if (it !== oldH) it.rubric = 'Головне';
      it.id = 'headline';
      if (it.lead) it.subtitle = it.lead;
    } else {
      if (it === oldH) it.rubric = 'Новини';
      if (!it.id || it.id === 'headline') it.id = it.slug = 'article-' + (Date.now() % 100000) + '-' + i;
    }
  });
  setIn(P, b.head, arr[0]);
  setIn(P, b.path, arr.slice(1));
}

function saveList(b, arr) {
  if (b.head) commitHead(b, arr);
  else setIn(P, b.path, arr);
  touch();
  renderTree();
}

// ── QUOTE VERIFICATION ──
const norm = t => String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/[’ʼ`]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
const QRE = /«([^«»]{2,400})»/g;
let CHAT_NORM = '', CHAT_SETS = [], QCACHE = new Map();
function indexChat() {
  const parts = [];
  MSG.forEach((m, i) => {
    parts.push({ t: m.text, m });
    let run = m.text;
    for (let j = i + 1; j < Math.min(i + 3, MSG.length) && MSG[j].sender === m.sender; j++) {
      run += ' ' + MSG[j].text; parts.push({ t: run, m });
    }
    if (m.desc) parts.push({ t: m.desc, m });
  });
  CHAT_NORM = parts.map(p => norm(p.t)).join(' | ');
  CHAT_SETS = parts.map(p => ({ set: new Set(norm(p.t).split(' ')), m: p.m }));
  QCACHE = new Map();
}
function quoteState(q) {
  if (QCACHE.has(q)) return QCACHE.get(q);
  const n = norm(q), words = n ? n.split(' ') : [];
  let r = null;
  if (n && CHAT_NORM.includes(n)) r = { ok: true };
  else if (words.length >= 3) {
    const qs = new Set(words); let best = null, bs = 0;
    for (const c of CHAT_SETS) {
      let k = 0; qs.forEach(w => c.set.has(w) && k++);
      const sc = k / qs.size;
      if (sc > bs) { bs = sc; best = c.m; }
    }
    r = bs >= 0.8 ? { ok: true } : { ok: false, best: bs >= 0.3 && !best?.fwd ? best : null };
  }
  QCACHE.set(q, r); return r;
}

// ── MEDIA ──
async function getMedia(id) {
  mediaCache[date] ??= {};
  return (mediaCache[date][id] ??= api().media_get(date, id));
}
function mediaEl(m) {
  if (!m) return el('small', {}, '—');
  if (m.kind === 'gif' || m.kind === 'video_sticker') return el('video', { src: m.data, autoplay: true, loop: true, muted: true, playsinline: true });
  if (m.kind === 'animated_sticker') return el('span', {}, m.emoji || '🙂');
  return el('img', { src: m.data, alt: '' });
}
const io = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return; io.unobserve(e.target);
  getMedia(e.target.dataset.id).then(m => {
    e.target.prepend(mediaEl(m));
    if (m?.desc) e.target.title = m.desc;
  });
}), { rootMargin: '250px' });
const lazyChip = (id, cls = 'chip', ...kids) => { const c = el('div', { class: cls, 'data-id': id }, ...kids); io.observe(c); return c; };

// ── SCREEN 1: LAUNCHER (LIST + CALENDAR) ──
function showLauncher() {
  state.screen = 'launcher';
  state.pickingQuoteIdx = null;
  $('#workspace-screen').hidden = true;
  $('#launcher-screen').hidden = false;
  renderLauncher();
}

function renderLauncher() {
  const body = $('#launcher-body');
  if (!DS.length) {
    body.replaceChildren(el('div', { class: 'empty-state' }, 'У папці data/ ще немає випусків. Натисніть «+ Новий випуск».'));
    return;
  }
  if (state.issueMode === 'list') {
    const sorted = [...DS].sort((a, b) => b.date.localeCompare(a.date));
    const today = localISO();
    body.replaceChildren(...sorted.map(it => el('button', {
      class: 'issue-card', onclick: () => openIssue(it.date)
    },
      el('div', {},
        it.date === today ? el('div', { class: 'issue-card-date' }, 'Сьогодні') : null,
        el('div', { class: 'issue-card-title' }, fmtDate(it.date))),
      el('div', { class: 'issue-card-meta' + (it.paper ? '' : ' chat-only') },
        it.paper ? 'Газета' : it.chat ? 'Лише чат' : 'Порожньо'))));
  } else {
    const y = state.calYear, m = state.calMonth;
    const first = new Date(y, m, 1);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7; // Mon=0
    const byIso = new Map(DS.map(x => [x.date, x]));
    const monthName = first.toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase());
    const wds = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
    const grid = el('div', { class: 'cal-grid' },
      ...wds.map(w => el('div', { class: 'cal-wd' }, w)),
      ...Array.from({ length: offset }, () => el('div', { class: 'cal-day empty' })));
    const today = localISO();
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const it = byIso.get(iso);
      const todayCls = iso === today ? ' today' : '';
      if (it) {
        grid.append(el('button', {
          class: 'cal-day has-issue' + todayCls, onclick: () => openIssue(iso), title: fmtDate(iso)
        },
          el('span', { class: 'cal-day-num' }, String(d)),
          el('span', { class: 'cal-day-tag' + (it.paper ? '' : ' chat') }, it.paper ? 'Випуск' : 'Чат')));
      } else {
        grid.append(el('button', {
          class: 'cal-day free' + todayCls, onclick: () => openNewIssueModal(iso),
          title: `Створити випуск на ${fmtDate(iso)}`, 'aria-label': `Створити випуск на ${fmtDate(iso)}`
        },
          el('span', { class: 'cal-day-num' }, String(d)),
          el('span', { class: 'cal-day-tag' })));
      }
    }
    const shift = delta => {
      state.calMonth += delta;
      if (state.calMonth < 0) { state.calMonth = 11; state.calYear--; }
      if (state.calMonth > 11) { state.calMonth = 0; state.calYear++; }
      renderLauncher();
    };
    const now = new Date();
    body.replaceChildren(
      el('div', { class: 'cal-head' },
        el('button', { class: 'btn-ghost', 'aria-label': 'Попередній місяць', title: 'Попередній місяць', onclick: () => shift(-1) }, '‹'),
        el('div', { class: 'cal-title' },
          el('span', { class: 'cal-month' }, monthName),
          (y !== now.getFullYear() || m !== now.getMonth())
            ? el('button', { class: 'btn-ghost subtle', onclick: () => { state.calYear = now.getFullYear(); state.calMonth = now.getMonth(); renderLauncher(); } }, 'Сьогодні')
            : null),
        el('button', { class: 'btn-ghost', 'aria-label': 'Наступний місяць', title: 'Наступний місяць', onclick: () => shift(1) }, '›')),
      grid);
  }
}

async function openIssue(d) {
  if (dirty && !(await save())) return;
  state.screen = 'workspace';
  $('#launcher-screen').hidden = true;
  $('#workspace-screen').hidden = false;
  await load(d);
}

// ── TREE RENDER (VS Code style) ──
function hasWarn(blockId, itemIdx = null) {
  return CHECK.some(x => x.level !== 'info' && x.block === blockId && (itemIdx == null || x.item === itemIdx));
}

function renderTree() {
  const box = $('#tree');
  const focusedVid = box.contains(document.activeElement) ? document.activeElement.dataset.vid : null;
  box.replaceChildren();
  if (!P) return;
  for (const b of blocks) {
    const isList = !b.raw && (b.list || b.strings);
    const arr = isList ? itemsOf(b) : null;
    const isOpen = !!state.expanded[b.id];
    const toggle = () => { state.expanded[b.id] = !state.expanded[b.id]; renderTree(); };
    const chev = el('span', {
      class: 'tree-chev' + (isList ? (isOpen ? ' open' : '') : ' empty'),
      onclick: e => { if (!isList) return; e.stopPropagation(); toggle(); }
    });
    chev.innerHTML = CHEV_SVG;

    // Parent shows a warning dot if it (or, while collapsed, any of its items) has issues
    const showWarn = hasWarn(b.id) && (!isList || !isOpen);
    const hid = blockHidden(b.id);
    const row = kbClick(el('div', {
      class: 'tree-row' + (state.view === b.id ? ' active' : '') + (hid ? ' is-hidden' : ''),
      title: hid ? 'Приховано в цьому випуску (Випуск → Розділи газети)' : null,
      role: 'treeitem', 'data-vid': b.id,
      'aria-expanded': isList ? String(isOpen) : false,
      onclick: () => openView(b.id),
      onkeydown: e => {
        if (!isList) return;
        if ((e.key === 'ArrowRight' && !isOpen) || (e.key === 'ArrowLeft' && isOpen)) { e.preventDefault(); toggle(); }
      }
    },
      chev,
      el('span', { class: 'tree-label' }, b.title),
      hid ? el('span', { class: 'tree-badge hid', 'aria-label': 'приховано' }, 'приховано') : null,
      showWarn ? el('span', { class: 'tree-warn', title: 'Є зауваження' }) : null,
      isList ? el('span', { class: 'tree-badge' }, String(arr.length)) : null,
      b.raw ? el('span', { class: 'tree-badge json' }, 'JSON') : null));

    const wrap = el('div', {}, row);
    if (isList) {
      const kids = el('div', { class: 'tree-children' + (isOpen ? '' : ' collapsed') });
      arr.forEach((it, idx) => {
        const vid = `${b.id}::${idx}`;
        const label = b.strings
          ? (plain(it) || `Пункт ${idx + 1}`)
          : (plain(it[b.item_title || 'title'] || it.text) || '(без назви)');
        kids.append(kbClick(el('div', {
          class: 'tree-child-row' + (state.view === vid ? ' active' : ''),
          role: 'treeitem', 'data-vid': vid,
          onclick: () => openView(vid)
        },
          el('span', { class: 'tree-label' }, label),
          hasWarn(b.id, idx) ? el('span', { class: 'tree-warn', title: 'Є зауваження' }) : null)));
      });
      wrap.append(kids);
    }
    box.append(wrap);
  }
  if (focusedVid) box.querySelector(`[data-vid="${CSS.escape(focusedVid)}"]`)?.focus();
}

async function openView(vid) {
  await destroyActiveEditor();
  state.view = vid;
  state.pickingQuoteIdx = null;
  if (NARROW.matches) setPanel('left', false);
  const [bid] = vid.split('::');
  if (vid.includes('::') && state.expanded[bid] === false) state.expanded[bid] = true;
  renderTree();
  renderMain();
  renderRight();
}

function breadcrumbs(bid, label, currentTitle) {
  return el('nav', { class: 'breadcrumbs' },
    el('button', { onclick: () => openView(bid) }, label),
    el('span', { class: 'bc-sep' }, '/'),
    el('span', { class: 'bc-cur' }, currentTitle));
}

// ── SORTABLE LIST HELPER ──
let drag = null;
function makeSortable(box, i, grip, row, move) {
  const clear = () => box.querySelectorAll('.drop-above,.drop-below').forEach(x => x.classList.remove('drop-above', 'drop-below'));
  grip.draggable = true;
  row.addEventListener('keydown', e => {
    if (e.target !== row || !e.altKey) return;
    if (e.key === 'ArrowUp') { e.preventDefault(); move(i, i - 1); }
    if (e.key === 'ArrowDown') { e.preventDefault(); move(i, i + 1); }
  });
  grip.addEventListener('dragstart', e => { drag = { box, i }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); });
  grip.addEventListener('dragend', () => { drag = null; clear(); });
  row.addEventListener('dragover', e => {
    if (!drag || drag.box !== box) return; e.preventDefault();
    const r = row.getBoundingClientRect(), up = e.clientY < r.top + r.height / 2;
    row.classList.toggle('drop-above', up); row.classList.toggle('drop-below', !up);
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below'));
  row.addEventListener('drop', e => {
    if (!drag || drag.box !== box) return; e.preventDefault();
    const r = row.getBoundingClientRect(); let to = e.clientY < r.top + r.height / 2 ? i : i + 1;
    const from = drag.i; if (from < to) to--; drag = null; clear(); move(from, to);
  });
}

// ── MAIN WORKSPACE RENDER ──
const BLOCK_REGEN = { short: 'Перегенерувати блок', jokes: 'Перегенерувати блок', hero: 'Перегенерувати блок', issue: 'Новий підзаголовок' };

function renderMain() {
  const main = $('#main');
  const doc = el('div', { class: 'doc-container' });
  main.replaceChildren(doc);
  main.scrollTop = 0;
  growAreas(doc); // runs after this render has filled doc

  if (!P) {
    doc.append(el('div', { class: 'empty-state' },
      el('p', {}, 'Для цієї дати ще немає газети.'),
      el('div', { class: 'empty-actions' },
        el('button', { class: 'btn-ghost', onclick: () => runStep('export', date) }, 'Експорт чату'),
        el('button', { class: 'btn-primary', onclick: () => runStep('generate', date) }, 'Згенерувати моделлю'))));
    return;
  }

  const [bid, idxStr] = state.view.split('::');
  const b = blocks.find(x => x.id === bid) || blocks[0];
  if (!b) return;
  const hb = hiddenBanner(b.id);
  if (hb) doc.append(hb);

  const isItem = idxStr !== undefined;
  const idx = isItem ? +idxStr : -1;

  // Special: Word of the day
  if (b.special === 'word') return renderWordScreen(doc);

  // Raw JSON block
  if (b.raw) {
    doc.append(el('div', { class: 'section-head' }, el('h1', {}, b.title)));
    const ta = el('textarea', { class: 'raw-area', spellcheck: 'false', 'aria-describedby': 'raw-err' });
    const err = el('div', { class: 'raw-err', id: 'raw-err', role: 'alert', hidden: true });
    ta.value = JSON.stringify(getIn(P, b.path), null, 2) ?? '';
    ta.addEventListener('input', () => {
      try {
        setIn(P, b.path, JSON.parse(ta.value));
        ta.classList.remove('bad'); err.hidden = true; touch();
      } catch (ex) {
        ta.classList.add('bad');
        err.textContent = `Помилка JSON: ${ex.message}. Поки помилку не виправлено, зміни не зберігаються.`;
        err.hidden = false;
        clearTimeout(saveTimer); setStatus('err');
      }
    });
    doc.append(ta, err);
    return;
  }

  const node = b.path ? getIn(P, b.path) : P;
  if (node === undefined && b.create !== undefined) {
    doc.append(
      el('div', { class: 'section-head' }, el('h1', {}, b.title)),
      el('div', { class: 'empty-state' },
        el('p', {}, 'Цього блока ще немає у випуску.'),
        el('button', { class: 'btn-primary', onclick: () => { setIn(P, b.path, structuredClone(b.create)); touch(); renderTree(); renderMain(); } }, 'Створити блок')));
    return;
  }

  // List Overview Screen (News, Quotes, Short, Jokes, Custom)
  if ((b.list || b.strings) && !isItem) return renderListScreen(doc, b);

  // Single Item Editors
  if (isItem && b.id === 'news') return renderNewsItem(doc, b, idx);
  if (isItem && b.id === 'quotes') return renderQuoteItem(doc, b, idx);
  if (isItem && b.id === 'custom') return renderCustomItem(doc, b, idx);
  if (isItem && b.strings) return renderStringItem(doc, b, idx);

  // Standalone Sections
  if (b.id === 'issue') return renderIssueScreen(doc, b);
  if (b.id === 'hero') return renderHeroScreen(doc, b);
  if (b.id === 'dialogue') return renderDialogueScreen(doc, b);
}

const CUSTOM_TYPES = { announce: 'Анонс', note: 'Нотатка' };

// ── UNIFIED LIST SCREEN ──
function renderListScreen(doc, b) {
  const arr = itemsOf(b);
  const fresh = () => JSON.parse(JSON.stringify(b.new || {}).replaceAll('{n}', Date.now() % 100000));
  const move = (from, to) => {
    if (to < 0 || to >= arr.length || to === from) return;
    arr.splice(to, 0, arr.splice(from, 1)[0]);
    saveList(b, arr); renderMain();
    $$('#main .list-row')[to]?.focus();
  };

  const actions = [];
  if (b.id === 'quotes') {
    actions.push(el('button', {
      class: 'btn-ghost',
      onclick: () => pickMessages({ multi: true, used: new Set(arr.map(x => x.message_id)) }, ms => {
        ms.forEach(m => arr.push({ message_id: m.id, sender: m.sender, time: m.time, text: quoteOf(m) }));
        saveList(b, arr); openView(`${b.id}::${arr.length - 1}`);
      })
    }, 'Додати'));
  } else if (b.id === 'news') {
    actions.push(el('button', { class: 'btn-ghost subtle', onclick: fragmentUI }, 'З фрагмента чату…'));
    actions.push(el('button', {
      class: 'btn-ghost',
      onclick: () => { arr.push(fresh()); saveList(b, arr); openView(`${b.id}::${arr.length - 1}`); }
    }, 'Додати'));
  } else {
    if (BLOCK_REGEN[b.id]) {
      actions.push(el('button', { class: 'btn-ghost subtle', onclick: () => blockRegenUI(b) }, 'Перегенерувати…'));
    }
    actions.push(el('button', {
      class: 'btn-ghost',
      onclick: () => {
        if (b.strings && !Array.isArray(getIn(P, b.path))) setIn(P, b.path, arr);
        arr.push(b.strings ? '' : fresh()); saveList(b, arr); state.autofocus = true; openView(`${b.id}::${arr.length - 1}`);
      }
    }, 'Додати'));
  }

  doc.append(el('div', { class: 'section-head' }, el('h1', {}, b.title), el('div', { class: 'head-actions' }, ...actions)));
  if (!arr.length) { doc.append(el('div', { class: 'empty-state' }, 'Тут поки порожньо.')); return; }

  const stack = el('div', { class: 'list-stack' });
  arr.forEach((it, i) => {
    let title = '', sub = '', metaNodes = [];
    let thumb = null;
    if (b.id === 'news') {
      title = plain(it.title) || '(без назви)';
      sub = plain(it.lead) || plain(it.body);
      const cover = (it.media_ids || [])[0];
      thumb = cover ? lazyChip(cover, 'row-thumb') : el('div', { class: 'row-thumb empty', 'aria-hidden': 'true' });
      if (it.rubric) metaNodes.push(el('span', { class: 'rubric-tag' + (i === 0 ? ' is-main' : '') }, it.rubric));
      if (hasWarn('news', i)) metaNodes.push(el('span', { class: 'tree-warn' }));
    } else if (b.id === 'quotes') {
      title = plain(it.text) || '…';
      sub = it.sender || '—';
      if (it.time) metaNodes.push(el('span', {}, it.time));
    } else if (b.strings) {
      title = plain(it) || '(порожньо)';
      if (hasWarn(b.id, i)) metaNodes.push(el('span', { class: 'tree-warn' }));
    } else {
      title = plain(it[b.item_title || 'title']) || '(без назви)';
      sub = plain(it[b.item_sub || 'text']);
      if (it.type) metaNodes.push(el('span', { class: 'rubric-tag' }, CUSTOM_TYPES[it.type] || it.type));
      if (it.meta) metaNodes.push(el('span', {}, it.meta));
    }

    const grip = gripEl({onclick: e => e.stopPropagation() });
    const row = kbClick(el('div', {
      class: 'list-row', role: 'button', onclick: () => openView(`${b.id}::${i}`),
      'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown'
    },
      grip,
      thumb,
      el('div', { class: 'list-row-main' },
        el('div', { class: 'list-row-title' }, title),
        sub ? el('div', { class: 'list-row-sub' }, sub) : null),
      metaNodes.length ? el('div', { class: 'list-row-meta' }, ...metaNodes) : null));
    makeSortable(stack, i, grip, row, move);
    stack.append(row);
  });
  doc.append(stack);
}

// ── NEWS SINGLE ITEM — one Editor.js document: title, lead, cover / illustrations and text ──
// JSON stays the same: title & lead ← first two blocks; media_ids ← chatMedia blocks in document order
// (the first one is the cover); body / body_blocks ← everything else.
const NEWS_HEAD_TOOLS = { articleTitle: { class: ArticleTitleTool }, articleLead: { class: ArticleLeadTool } };
const isHeadBlock = t => t === 'articleTitle' || t === 'articleLead';

function newsDocBlocks(it) {
  // legacy data: body_blocks could start with an old H1 / lead block
  let body = Array.isArray(it.body_blocks) && it.body_blocks.length ? it.body_blocks : textToBlocks(it.body);
  body = body.filter(bl => bl.type !== 'lead' && !isHeadBlock(bl.type) && !(bl.type === 'header' && bl.data?.level === 1));
  // media that live only in media_ids (old gallery) join the document: cover right after the lead, the rest at the end
  const inDoc = new Set(body.filter(bl => bl.type === 'chatMedia' && bl.data?.media_id).map(bl => bl.data.media_id));
  const ids = (it.media_ids || []).filter(Boolean);
  const missing = ids.filter(id => !inDoc.has(id));
  const media = id => ({ type: 'chatMedia', data: { media_id: id, caption: '' } });
  const head = [];
  if (ids[0] && missing.includes(ids[0])) head.push(media(ids[0]));
  const tail = missing.filter(id => id !== ids[0] || !head.length).map(media);
  const text = body.length ? body : [{ type: 'paragraph', data: { text: '' } }];
  return [
    { type: 'articleTitle', data: { text: it.title || '' } },
    { type: 'articleLead', data: { text: it.lead || '' } },
    ...head, ...text, ...tail
  ];
}

function renderNewsItem(doc, b, i) {
  const arr = itemsOf(b), it = arr[i];
  if (!it) return openView(b.id);
  const path = i === 0 ? b.head : `${b.path}.${i - 1}`;

  const bc = breadcrumbs('news', 'Новини', plain(it.title) || '(без назви)');
  const rubInp = el('input', {
    class: 'prop-input', value: it.rubric || '', placeholder: 'Без рубрики', list: 'rubric-list',
    'aria-label': 'Рубрика', size: Math.max(8, (it.rubric || '').length + 1),
    oninput: e => { it.rubric = e.target.value; e.target.size = Math.max(8, e.target.value.length + 1); saveList(b, arr); }
  });
  const more = svgBtn({
    class: 'icon-btn', title: 'Ще дії зі статтею', 'aria-label': 'Ще дії зі статтею', 'aria-haspopup': 'menu',
    'data-menu-anchor': true,
    onclick: e => popMenu(e.currentTarget, [
      i > 0 ? { label: 'Зробити головною новиною', run: () => {
        arr.unshift(arr.splice(i, 1)[0]); saveList(b, arr); openView('news::0'); toast('Тепер це головна новина');
      } } : null,
      { label: 'Перегенерувати моделлю…', run: () => regenUI(path, b.fields) },
      { label: 'Дублювати', run: () => {
        const c = JSON.parse(JSON.stringify(it));
        c.id = c.slug = 'article-' + (Date.now() % 100000);
        if (i === 0) c.rubric = 'Новини';
        arr.splice(i + 1, 0, c); saveList(b, arr); openView(`news::${i + 1}`); toast('Копію створено');
      } }
    ])
  }, DOTS_SVG);
  const del = deleteBtn(() => {
    if (arr.length === 1) return toast('У випуску має лишитися хоча б одна новина');
    removeItem(b, arr, i);
  });

  const edHost = el('div', { class: 'editorjs-host news-doc' });
  const warnBox = el('div', { class: 'ed-warn-stack' });
  const paintQuoteWarnings = () => {
    const seen = new Set(), rows = [];
    for (const mt of String(it.body || '').matchAll(QRE)) {
      const q = mt[1], st = quoteState(q);
      if (!st || st.ok || seen.has(q)) continue;
      seen.add(q);
      const best = st.best, real = best ? quoteOf(best) : '';
      rows.push(el('div', { class: 'ed-warn' },
        el('div', {}, `Цитати «${q.slice(0, 80)}» немає в чаті`,
          best ? el('small', {}, `Найближче — ${best.sender}, ${best.time}: «${real.slice(0, 110)}»`) : null),
        best ? el('button', {
          class: 'btn-ghost', onclick: () => {
            it.body = it.body.replace(`«${q}»`, `«${real}»`);
            if (Array.isArray(it.body_blocks)) {
              it.body_blocks.forEach(bl => { if (bl.data?.text) bl.data.text = bl.data.text.replace(`«${q}»`, `«${real}»`); });
            }
            saveList(b, arr); openView(`news::${i}`); toast('Цитату замінено');
          }
        }, 'Замінити') : null));
    }
    warnBox.replaceChildren(...rows);
    warnBox.hidden = !rows.length;
  };

  const stats = el('span', { class: 'prop-note' });
  const paintStats = () => {
    const words = plain(it.body).split(/\s+/).filter(Boolean).length;
    const media = (it.media_ids || []).length;
    stats.textContent = [words && `${words} сл. · ~${Math.max(1, Math.round(words / 180))} хв`, media && `медіа: ${media}`].filter(Boolean).join(' · ');
  };
  paintStats();

  // Document properties row: rubric (+ «Головна»), stats, actions
  doc.append(bc,
    el('div', { class: 'doc-props' },
      el('label', { class: 'prop' }, el('span', { class: 'prop-name' }, 'Рубрика'), rubInp),
      i === 0 ? el('span', { class: 'rubric-tag is-main', title: 'Перша новина — новина дня' }, 'Головна') : null,
      stats,
      el('div', { class: 'head-actions' }, del, more)),
    edHost, warnBox);

  const setBcTitle = () => { const c = doc.querySelector('.bc-cur'); if (c) c.textContent = plain(it.title) || '(без назви)'; };

  // Without Editor.js: plain fields + gallery, so nothing is lost
  if (!window.EditorJS) {
    const t = titleField(it.title, 'Заголовок новини', v => { it.title = v; setBcTitle(); saveList(b, arr); });
    const l = titleField(it.lead, 'Короткий лід (тизер)…', v => { it.lead = v; saveList(b, arr); }, 'lead-input');
    const body = el('div', { class: 'editorjs-host' });
    edHost.replaceWith(t, l, body);
    warnBox.after(el('div', { class: 'media-section' }, el('label', { class: 'clean-label' }, 'Обкладинка й ілюстрації'),
      mediaField(it, 'media_ids', () => { saveList(b, arr); paintStats(); })));
    mountEditorJS(body, textToBlocks(it.body), blks => {
      it.body_blocks = blks; it.body = blocksToText(blks); saveList(b, arr); paintQuoteWarnings(); paintStats();
    }, { allowMedia: false });
    paintQuoteWarnings();
    return;
  }

  // First chatMedia with a picture = cover (label via CSS)
  const markCover = () => {
    const all = [...edHost.querySelectorAll('.chat-media-block')];
    const cover = all.find(n => n.dataset.media);
    all.forEach(n => n.classList.toggle('is-cover', n === cover));
  };
  new MutationObserver(() => requestAnimationFrame(markCover)).observe(edHost, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-media'] });

  // Title and lead must stay the first two blocks
  let fixing = false;
  const keepHead = async ed => {
    if (fixing) return;
    fixing = true;
    try {
      const find = name => { for (let k = 0; k < ed.blocks.getBlocksCount(); k++) if (ed.blocks.getBlockByIndex(k)?.name === name) return k; return -1; };
      let t = find('articleTitle');
      if (t < 0) { ed.blocks.insert('articleTitle', { text: it.title || '' }, {}, 0, false); t = 0; }
      else if (t !== 0) ed.blocks.move(0, t);
      let l = find('articleLead');
      if (l < 0) ed.blocks.insert('articleLead', { text: it.lead || '' }, {}, 1, false);
      else if (l !== 1) ed.blocks.move(1, l);
    } finally { fixing = false; }
  };

  mountEditorJS(edHost, newsDocBlocks(it), blks => {
    const t = blks.find(x => x.type === 'articleTitle'), l = blks.find(x => x.type === 'articleLead');
    if (t) it.title = t.data?.text || '';
    if (l) it.lead = l.data?.text || '';
    const body = blks.filter(x => !isHeadBlock(x.type));
    const ids = [];
    body.forEach(x => { const id = x.type === 'chatMedia' && x.data?.media_id; if (id && !ids.includes(id)) ids.push(id); });
    it.media_ids = ids;
    it.body_blocks = body;
    it.body = blocksToText(body);
    saveList(b, arr);
    setBcTitle(); paintQuoteWarnings(); paintStats();
    if ((!t || !l || blks[0]?.type !== 'articleTitle' || blks[1]?.type !== 'articleLead') && activeEditor?.instance) keepHead(activeEditor.instance);
  }, {
    allowMedia: true, extraTools: NEWS_HEAD_TOOLS,
    onReady: ed => { markCover(); if (!it.title) ed.caret.setToBlock(0, 'start'); }
  });
  paintQuoteWarnings();
}

function mediaField(node, key, onChanged) {
  const ids = node[key] ||= [], box = el('div', { class: 'chips' });
  const redo = () => { box.replaceWith(mediaField(node, key, onChanged)); };
  ids.forEach((id, idx) => box.append(lazyChip(id, 'chip',
    el('button', {
      type: 'button', class: 'x', title: 'Прибрати', 'aria-label': 'Прибрати медіа',
      onclick: () => {
        const snap = [...ids]; ids.splice(idx, 1); onChanged(); redo();
        toast('Медіа прибрано', 'Скасувати', () => { ids.splice(0, ids.length, ...snap); onChanged(); openView(state.view); });
      }
    }, '✕'),
    idx ? el('button', { type: 'button', class: 'cv', title: 'Зробити обкладинкою', onclick: () => { ids.unshift(ids.splice(idx, 1)[0]); onChanged(); redo(); } }, '★ Зробити обкладинкою')
        : el('span', { class: 'rb' }, 'Обкладинка'))));
  const add = m => { if (m?.media_id && !ids.includes(m.media_id)) { ids.push(m.media_id); onChanged(); redo(); } };
  const addm = el('button', {
    type: 'button', class: 'addm',
    onclick: () => pickMessages({ media: true }, ([m]) => add(m))
  }, '+ З чату');
  addm.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('application/x-msg')) { e.preventDefault(); addm.classList.add('dragover'); } });
  addm.addEventListener('dragleave', () => addm.classList.remove('dragover'));
  addm.addEventListener('drop', e => { e.preventDefault(); addm.classList.remove('dragover'); add(MSGMAP.get(+e.dataTransfer.getData('application/x-msg'))); });
  box.append(addm);
  box.addMedia = add;
  return box;
}

// ── QUOTE SINGLE ITEM (Clean card, pick from chat) ──
function renderQuoteItem(doc, b, i) {
  const arr = itemsOf(b), q = arr[i];
  if (!q) return openView(b.id);
  const isPicking = state.pickingQuoteIdx === i;
  const searchInDialog = () => pickMessages({ used: new Set(arr.map(x => x.message_id)) }, ([m]) => {
    if (!m) return;
    q.message_id = m.id; q.sender = m.sender; q.time = m.time; q.text = quoteOf(m);
    state.pickingQuoteIdx = null;
    saveList(b, arr); renderMain(); renderRight(); toast('Цитату оновлено');
  });

  doc.append(
    breadcrumbs('quotes', 'Цитати дня', shorten(plain(q.text) || `Цитата ${i + 1}`, 60)),
    el('figure', { class: 'quote-doc' },
      el('blockquote', { class: 'quote-text' }, plain(q.text) || '…'),
      el('figcaption', { class: 'quote-meta' }, [q.sender || '—', q.time].filter(Boolean).join(' · '))),
    el('div', { class: 'quote-actions' },
      el('button', { class: 'btn-ghost', disabled: isPicking, onclick: () => startPickQuote(i) }, 'Замінити з чату'),
      deleteBtn(() => removeItem(b, arr, i))),
    isPicking ? el('div', { class: 'pick-banner' },
      el('span', {}, 'Клікніть повідомлення в панелі «Чат» праворуч, щоб замінити цитату.'),
      el('div', { class: 'head-actions' },
        el('button', { class: 'btn-ghost subtle', onclick: searchInDialog }, 'Шукати у вікні…'),
        el('button', { class: 'btn-ghost', onclick: () => { state.pickingQuoteIdx = null; renderMain(); renderRight(); } }, 'Скасувати'))) : null);
}

function startPickQuote(i) {
  state.pickingQuoteIdx = i;
  state.rtab = 'chat';
  setPanel('right', true);
  $$('.rtabs button').forEach(btn => btn.classList.toggle('active', btn.dataset.rtab === 'chat'));
  renderMain(); renderRight();
}

// ── MARKDOWN SHORTCUTS FOR PLAIN TEXT FIELDS (Ctrl+B / Ctrl+I) ──
function mdShortcuts(t, onChange) {
  t.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const mark = (k === 'b' || k === 'и') ? '**' : (k === 'i' || k === 'ш') ? '*' : null;
    if (!mark) return;
    e.preventDefault();
    const { selectionStart: a, selectionEnd: z, value: v } = t;
    const sel = v.slice(a, z);
    // toggle off if the selection is already wrapped
    if (v.slice(a - mark.length, a) === mark && v.slice(z, z + mark.length) === mark) {
      t.value = v.slice(0, a - mark.length) + sel + v.slice(z + mark.length);
      t.setSelectionRange(a - mark.length, z - mark.length);
    } else {
      t.value = v.slice(0, a) + mark + sel + mark + v.slice(z);
      t.setSelectionRange(a + mark.length, z + mark.length);
    }
    autoGrow(t); onChange(t.value);
  });
}

// ── SHORT / JOKES SINGLE ITEM (breadcrumbs + plain Editor.js, like every other item) ──
function renderStringItem(doc, b, i) {
  const arr = itemsOf(b);
  if (i < 0 || i >= arr.length) return openView(b.id);
  const edHost = el('div', { class: 'editorjs-host' });
  doc.append(
    breadcrumbs(b.id, b.title, shorten(plain(arr[i]) || `№${i + 1}`, 60)),
    el('div', { class: 'ed-meta-bar' },
      el('div', { class: 'ed-meta-fields' }, el('span', { class: 'field-note' }, `№${i + 1} з ${arr.length}`)),
      deleteBtn(() => removeItem(b, arr, i))),
    edHost);
  const autofocus = !!state.autofocus; state.autofocus = false;
  mountEditorJS(edHost, textToBlocks(arr[i]), blks => {
    arr[i] = blocksToText(blks);
    const cur = doc.querySelector('.bc-cur');
    if (cur) cur.textContent = shorten(plain(arr[i]) || `№${i + 1}`, 60);
    saveList(b, arr);
  }, { allowMedia: false, rich: false, autofocus });
}

// ── CUSTOM BLOCK ITEM (title field + Editor.js) ──
function renderCustomItem(doc, b, i) {
  const arr = itemsOf(b), it = arr[i];
  if (!it) return openView(b.id);
  const sel = el('select', { class: 'ed-inline-select', 'aria-label': 'Тип блока', onchange: e => { it.type = e.target.value; saveList(b, arr); } },
    el('option', { value: 'announce', selected: it.type === 'announce' }, 'Анонс'),
    el('option', { value: 'note', selected: it.type === 'note' }, 'Нотатка'));
  const metaInp = el('input', { class: 'ed-inline-input', 'aria-label': 'Дата / підпис', value: it.meta || '', placeholder: 'Дата / підпис', oninput: e => { it.meta = e.target.value; saveList(b, arr); } });
  const edHost = el('div', { class: 'editorjs-host' });
  const titleInp = titleField(it.title, 'Заголовок', v => {
    it.title = v;
    const bcCur = doc.querySelector('.bc-cur');
    if (bcCur) bcCur.textContent = plain(v) || '(без назви)';
    saveList(b, arr);
  });
  titleInp.setAttribute('aria-label', 'Заголовок');

  doc.append(
    breadcrumbs('custom', b.title, plain(it.title) || '(без назви)'),
    el('div', { class: 'ed-meta-bar' },
      el('div', { class: 'ed-meta-fields' }, sel, metaInp),
      deleteBtn(() => removeItem(b, arr, i))),
    titleInp, edHost);

  let initial = Array.isArray(it.blocks) && it.blocks.length ? it.blocks : textToBlocks(it.text);
  initial = initial.filter(bl => !(bl.type === 'header' && bl.data?.level === 1));
  if (!initial.length) initial = [{ type: 'paragraph', data: { text: '' } }];
  mountEditorJS(edHost, initial, blks => {
    it.blocks = blks;
    it.text = blocksToText(blks);
    saveList(b, arr);
  }, { allowMedia: true });
}

// ── ISSUE / HERO / DIALOGUE / WORD SCREENS ──

// ── ISSUE SETTINGS: template / number / page sections are stored in the issue JSON (render.py reads them) ──
const EDITOR_KEYS = ['template', 'issue', 'layout'];
// Must match SECTIONS in render.py
const SECTION_DEFS = [
  { key: 'main', title: 'Головне', note: 'Новини дня', fixed: true },
  { key: 'overheard', title: 'Підслухано в чаті', rubrics: [['dialogue', 'Діалог дня'], ['quotes', 'Цитати дня']] },
  { key: 'more', title: 'Ще за день', rubrics: [['hero', 'Герой дня'], ['sticker', 'Стікер дня'], ['short', 'Коротко'], ['jokes', 'Анекдоти']] },
  { key: 'stats', title: 'Цифри дня', tplOnly: true },
  { key: 'gallery', title: 'Фото та відео за день' },
  { key: 'games', title: 'Ігри', rubrics: [['wordle', 'Wordle']], tplOnly: true }
];
const DEFAULT_ORDER = SECTION_DEFS.map(x => x.key);
// editor block id → rubric key in layout.hidden
const BLOCK_RUBRIC = { dialogue: 'dialogue', quotes: 'quotes', hero: 'hero', short: 'short', jokes: 'jokes', word: 'wordle' };

function layoutOf(p = P) {
  const lay = p?.layout || {};
  const order = (lay.order || []).filter(k => DEFAULT_ORDER.includes(k));
  DEFAULT_ORDER.forEach(k => { if (!order.includes(k)) order.push(k); });
  return { order, hidden: new Set((lay.hidden || []).filter(h => h !== 'main')) };
}
function saveLayout(order, hidden) {
  const isDefault = order.join() === DEFAULT_ORDER.join() && !hidden.size;
  if (isDefault) delete P.layout;
  else P.layout = { order, hidden: [...hidden] };
  touch(); renderTree();
}
// Is a rubric (or the section containing it) hidden in this issue?
function rubricHidden(key, lay = layoutOf()) {
  if (lay.hidden.has(key)) return true;
  const sec = SECTION_DEFS.find(x => x.rubrics?.some(([k]) => k === key));
  return !!(sec && lay.hidden.has(sec.key));
}
const blockHidden = bid => !!(P && BLOCK_RUBRIC[bid] && rubricHidden(BLOCK_RUBRIC[bid]));
function showRubric(bid) {
  const key = BLOCK_RUBRIC[bid], lay = layoutOf();
  lay.hidden.delete(key);
  const sec = SECTION_DEFS.find(x => x.rubrics?.some(([k]) => k === key));
  if (sec) lay.hidden.delete(sec.key);
  saveLayout(lay.order, lay.hidden);
}
// Banner on screens of hidden rubrics
function hiddenBanner(bid) {
  if (!blockHidden(bid)) return null;
  return el('div', { class: 'hidden-banner' },
    el('span', {}, 'Рубрику приховано в цьому випуску — у газету вона не потрапить.'),
    el('button', { class: 'btn-ghost', onclick: () => { showRubric(bid); renderMain(); toast('Рубрику знову показано'); } }, 'Показати в газеті'));
}

// Build speed is a personal preference (all issues); kept for the session and in localStorage when available
const BUILD = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('visnyk.build') || '{}'); } catch {}
  return { quick: saved.quick ?? true };
})();
let TEMPLATES = [];
const saveBuild = () => { try { localStorage.setItem('visnyk.build', JSON.stringify(BUILD)); } catch {} };
const tplName = id => TEMPLATES.find(t => t.id === (id || ''))?.name || (id ? id : 'Стандартний');
function syncBuildBtn() {
  const btn = $('#build-btn'); if (!btn) return;
  btn.title = `Зібрати газету · шаблон: ${tplName(P?.template)}${BUILD.quick ? ' · без PDF' : ' · з PDF'}`;
}

function card(title, ...kids) {
  return el('section', { class: 'card' }, title ? el('h2', { class: 'card-title' }, title) : null, ...kids);
}

function renderIssueScreen(doc, b) {
  P.content ||= {};

  // ── Газета: name, number, tagline
  const numInp = el('input', {
    id: 'f-num', class: 'clean-input field-num', inputmode: 'numeric', placeholder: 'авто', value: P.issue ?? '',
    oninput: e => {
      const v = e.target.value.replace(/\D/g, '');
      if (v !== e.target.value) e.target.value = v;
      if (v) P.issue = +v; else delete P.issue;
      numNote.textContent = numText(); touch();
    }
  });
  let autoNum = null;
  const numText = () => P.issue
    ? `Вручну: №${P.issue}` + (autoNum ? ` (автоматично було б №${autoNum})` : '')
    : (autoNum ? `Автоматично: №${autoNum} — від дати першого випуску` : 'Автоматичного номера немає: у .env не задано NEWSPAPER_START');
  const numNote = el('small', { class: 'field-note' }, numText());
  api().issue_info?.(date).then(r => { autoNum = r?.auto ?? null; numInp.placeholder = autoNum ? String(autoNum) : 'немає'; numNote.textContent = numText(); }).catch(() => {});

  const paper = card('Газета',
    el('div', { class: 'issue-grid' },
      el('div', { class: 'clean-field' },
        el('label', { class: 'clean-label', for: 'f-name' }, 'Назва газети'),
        el('input', { id: 'f-name', class: 'clean-input', value: P.newspaper_name || '', oninput: e => { P.newspaper_name = e.target.value; touch(); } })),
      el('div', { class: 'clean-field' },
        el('label', { class: 'clean-label', for: 'f-num' }, 'Номер випуску'),
        numInp, numNote)),
    el('div', { class: 'clean-field' },
      el('div', { class: 'label-row' },
        el('label', { class: 'clean-label', for: 'f-tag' }, 'Підзаголовок випуску'),
        el('button', { class: 'btn-ghost subtle sm', onclick: () => blockRegenUI(b) }, 'Згенерувати новий…')),
      el('input', { id: 'f-tag', class: 'clean-input', value: P.content.tagline || '', oninput: e => { P.content.tagline = e.target.value; touch(); } })));

  // ── Збирання: per-issue template + personal speed toggle
  const tplSel = el('select', { id: 'f-tpl', class: 'ed-inline-select w-full' });
  const tplDesc = el('small', { class: 'field-note' });
  const paintTpl = () => {
    const cur = P.template || '';
    const known = TEMPLATES.some(t => t.id === cur);
    tplSel.replaceChildren(
      ...TEMPLATES.map(t => el('option', { value: t.id, selected: t.id === cur }, t.name)),
      !known && cur ? el('option', { value: cur, selected: true }, `${cur} (не знайдено)`) : null);
    tplDesc.textContent = !known && cur
      ? `Шаблону «${cur}» немає в папці templates/ — збирання впаде. Оберіть інший.`
      : (TEMPLATES.find(t => t.id === cur)?.desc || '');
    tplDesc.classList.toggle('bad', !known && !!cur);
    secNote.hidden = !cur;
    syncBuildBtn();
  };
  tplSel.addEventListener('change', () => {
    if (tplSel.value) P.template = tplSel.value; else delete P.template;
    touch(); paintTpl();
  });
  const quick = el('input', { type: 'checkbox', id: 'f-quick', checked: BUILD.quick, onchange: e => { BUILD.quick = e.target.checked; saveBuild(); syncBuildBtn(); } });
  const build = card('Збирання',
    el('div', { class: 'clean-field' },
      el('label', { class: 'clean-label', for: 'f-tpl' }, 'Шаблон цього випуску'),
      tplSel, tplDesc),
    el('label', { class: 'check-row' }, quick, el('span', {}, 'Швидко, без PDF', el('small', {}, 'Для всіх випусків. Лише HTML — збирається за кілька секунд'))),
    el('div', { class: 'card-actions' },
      el('button', { class: 'btn-primary', 'data-step': 'render', onclick: () => runStep('render', date) }, 'Зібрати'),
      el('button', { class: 'btn-ghost', onclick: () => $('#open-browser-btn').click() }, 'Відкрити в браузері')));

  // ── Розділи газети: order + visibility
  const secNote = el('p', { class: 'field-note warn-note', hidden: true },
    'Порядок розділів і приховування «Цифр дня» та «Ігор» працюють у стандартному шаблоні. Приховування інших рубрик — у будь-якому.');
  const secList = el('div', { class: 'sec-list', role: 'list' });
  const paintSections = (focusKey) => {
    const lay = layoutOf();
    secList.replaceChildren(...lay.order.map((key, i) => {
      const def = SECTION_DEFS.find(x => x.key === key);
      const off = lay.hidden.has(key);
      const move = to => {
        if (to < 0 || to >= lay.order.length) return;
        lay.order.splice(to, 0, lay.order.splice(i, 1)[0]);
        saveLayout(lay.order, lay.hidden); paintSections(key);
      };
      const toggle = (k, on) => { on ? lay.hidden.delete(k) : lay.hidden.add(k); saveLayout(lay.order, lay.hidden); paintSections(); };
      const sw = def.fixed ? el('span', { class: 'sec-fixed', title: 'Новини є в кожному випуску' }, 'завжди')
        : el('label', { class: 'switch', title: off ? 'Показати розділ' : 'Сховати розділ' },
            el('input', { type: 'checkbox', role: 'switch', checked: !off, 'aria-label': `Показувати «${def.title}»`, onchange: e => toggle(key, e.target.checked) }),
            el('i', { 'aria-hidden': 'true' }));
      const grip = gripEl({ });
      const row = el('div', {
        class: 'sec-row' + (off ? ' off' : ''), role: 'listitem', tabindex: '0', 'data-key': key,
        'aria-label': `${i + 1}. ${def.title}${off ? ', приховано' : ''}`,
        'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown'
      },
        grip,
        el('span', { class: 'sec-num' }, String(i + 1)),
        el('div', { class: 'sec-main' },
          el('div', { class: 'sec-title' }, def.title, def.note ? el('small', {}, def.note) : null),
          def.rubrics ? el('div', { class: 'sec-rubrics' }, ...def.rubrics.map(([k, label]) => {
            const on = !lay.hidden.has(k);
            return el('button', {
              class: 'fpill' + (on ? ' on' : ''), disabled: off, 'aria-pressed': String(on),
              title: on ? 'Сховати рубрику' : 'Показати рубрику',
              onclick: () => toggle(k, !on)
            }, (on ? '✓ ' : '') + label);
          })) : null),
        el('div', { class: 'sec-move' },
          el('button', { class: 'icon-btn', title: 'Вище', 'aria-label': `«${def.title}» вище`, disabled: i === 0, onclick: () => move(i - 1) }, '↑'),
          el('button', { class: 'icon-btn', title: 'Нижче', 'aria-label': `«${def.title}» нижче`, disabled: i === lay.order.length - 1, onclick: () => move(i + 1) }, '↓')),
        sw);
      makeSortable(secList, i, grip, row, (from, to) => {
        if (to < 0 || to >= lay.order.length || to === from) return;
        lay.order.splice(to, 0, lay.order.splice(from, 1)[0]); saveLayout(lay.order, lay.hidden); paintSections(lay.order[to]);
      });
      return row;
    }));
    if (focusKey) secList.querySelector(`[data-key="${focusKey}"]`)?.focus();
    resetBtn.hidden = !P.layout;
  };
  const resetBtn = el('button', {
    class: 'btn-ghost subtle sm', onclick: () => {
      const snap = P.layout && structuredClone(P.layout);
      delete P.layout; touch(); renderTree(); paintSections();
      toast('Розділи скинуто', 'Скасувати', () => { P.layout = snap; touch(); renderTree(); renderMain(); });
    }
  }, 'Як за замовчуванням');
  const sections = el('section', { class: 'card' },
    el('div', { class: 'card-head' }, el('h2', { class: 'card-title' }, 'Розділи газети'), resetBtn),
    el('p', { class: 'card-sub' }, 'Порядок на головній сторінці. Приховане лишається у файлі випуску — його можна повернути будь-коли.'),
    secNote, secList);

  doc.append(el('div', { class: 'section-head' }, el('h1', {}, b.title), el('span', { class: 'section-sub' }, fmtDate(date))),
    paper, build, sections);
  paintSections(); paintTpl();
  refreshTemplates().then(paintTpl);
}

function renderHeroScreen(doc, b) {
  let h = getIn(P, b.path);
  if (!h || typeof h !== 'object') { h = {}; setIn(P, b.path, h); }
  const avatar = el('div', { class: 'avatar lg', 'aria-hidden': 'true' }, initials(h.sender));
  const count = el('span', { class: 'field-note' });
  const paintCount = () => {
    const n = MSG.filter(m => m.sender === h.sender).length;
    count.textContent = h.sender ? (n ? `У чаті за день: ${n} повідомл.` : 'У чаті за день не писав(ла)') : '';
  };
  const name = el('input', {
    class: 'hero-name', list: 'senders', value: h.sender || '', placeholder: 'Ім’я героя', 'aria-label': 'Хто',
    oninput: e => { h.sender = e.target.value; avatar.textContent = initials(h.sender); paintCount(); touch(); }
  });
  const title = el('input', {
    class: 'hero-title', value: h.title || '', placeholder: 'Звання, напр. «Головний оптиміст чату»', 'aria-label': 'Звання',
    oninput: e => { h.title = e.target.value; touch(); }
  });
  const reason = el('textarea', { class: 'clean-area hero-reason', rows: '3', placeholder: 'За що — одним-двома реченнями…', 'aria-label': 'За що' });
  reason.value = h.reason || '';
  reason.addEventListener('input', () => { h.reason = reason.value; autoGrow(reason); touch(); });
  reason.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) e.preventDefault(); }); // one paragraph
  mdShortcuts(reason, v => { h.reason = v; touch(); });
  requestAnimationFrame(() => autoGrow(reason));
  paintCount();

  doc.append(
    el('div', { class: 'section-head' }, el('h1', {}, b.title),
      el('div', { class: 'head-actions' },
        el('button', {
          class: 'btn-ghost', onclick: () => pickMessages({ title: 'Оберіть повідомлення героя' }, ([m]) => {
            if (!m) return;
            h.sender = m.sender; name.value = m.sender; avatar.textContent = initials(m.sender); paintCount(); touch();
          })
        }, 'Обрати з чату'),
        el('button', { class: 'btn-ghost subtle', onclick: () => blockRegenUI(b) }, 'Перегенерувати…'))),
    el('div', { class: 'hero-card' },
      el('div', { class: 'hero-head' }, avatar, el('div', { class: 'hero-who' }, name, title)),
      el('label', { class: 'clean-label' }, 'За що'),
      reason,
      el('div', { class: 'hero-foot' }, count, el('span', { class: 'field-note' }, 'Ctrl+B / Ctrl+I — жирний / курсив'))));
}

function renderDialogueScreen(doc, b) {
  let d = getIn(P, b.path);
  if (!d || typeof d !== 'object') { d = {}; setIn(P, b.path, d); }
  d.messages ||= [];
  const syncRange = () => { if (d.messages.length) { d.time_range = `${d.messages[0].time} – ${d.messages[d.messages.length - 1].time}`; rangeInp.value = d.time_range; } };
  const rangeInp = el('input', { class: 'clean-input', value: d.time_range || '', oninput: e => { d.time_range = e.target.value; touch(); } });
  doc.append(
    el('div', { class: 'section-head' }, el('h1', {}, b.title),
      el('button', {
        class: 'btn-ghost',
        onclick: () => pickMessages({ multi: true, title: 'Оберіть репліки діалогу' }, ms => {
          ms.forEach(m => d.messages.push({ sender: m.sender, time: m.time, text: quoteOf(m) }));
          d.messages.sort((x, y) => String(x.time).localeCompare(String(y.time)));
          syncRange(); touch(); renderMain();
        })
      }, 'Додати репліки')),
    el('div', { class: 'clean-grid-2' },
      el('div', {}, el('label', { class: 'clean-label' }, 'Тема'),
        el('input', { class: 'clean-input', value: d.topic || '', oninput: e => { d.topic = e.target.value; touch(); } })),
      el('div', {}, el('label', { class: 'clean-label' }, 'Проміжок часу'), rangeInp)),
    el('label', { class: 'clean-label' }, `Репліки (${d.messages.length})`),
    ...(d.messages.length ? d.messages.map((m, i) => {
      const t = el('textarea', { class: 'dlg-text', rows: '1', 'aria-label': `Репліка ${m.sender || ''}` });
      t.value = m.text || '';
      t.addEventListener('input', () => { m.text = t.value; autoGrow(t); touch(); });
      requestAnimationFrame(() => autoGrow(t));
      return el('div', { class: 'dlg-bubble' },
        el('div', { class: 'dlg-bubble-body' },
          el('div', { class: 'dlg-bubble-head' }, el('span', { class: 'chat-author' }, m.sender || '—'), el('span', { class: 'chat-time' }, m.time || '')),
          t),
        el('button', {
          class: 'icon-btn', title: 'Видалити репліку', 'aria-label': 'Видалити репліку', onclick: () => {
            const snap = [...d.messages]; d.messages.splice(i, 1); syncRange(); touch(); renderMain();
            toast('Репліку видалено', 'Скасувати', () => { d.messages.splice(0, d.messages.length, ...snap); syncRange(); touch(); renderMain(); });
          }
        }, '✕'));
    }) : [el('div', { class: 'empty-state' }, 'Реплік ще немає. Натисніть «Додати репліки».')]));
}

function renderWordScreen(doc) {
  const w = P.word ||= { word: '', len: 0, hint: '', why: '', dictionary: [] };
  w.dictionary ||= [];
  const tiles = el('div', { class: 'word-tiles' });
  const paintTiles = () => {
    const chars = [...String(w.word || '').trim()];
    tiles.replaceChildren(...(chars.length ? chars.map(c => el('div', { class: 'word-tile' }, c)) : [el('span', { class: 'muted' }, 'Введіть слово')]));
  };
  const wordInp = el('input', {
    class: 'clean-input word-input',
    value: w.word || '', placeholder: 'Загадане слово…',
    oninput: e => { w.word = e.target.value.trim().toLowerCase(); w.len = [...w.word].length; paintTiles(); touch(); }
  });
  paintTiles();

  const chipsBox = el('div', { class: 'dict-chips' });
  const dictLbl = el('label', { class: 'clean-label' });
  const paintDict = (focusAdd = false) => {
    dictLbl.textContent = `Словник випуску (${w.dictionary.length})`;
    chipsBox.replaceChildren(
      ...w.dictionary.map((dw, idx) => el('span', { class: 'dict-chip' }, dw,
        el('button', {
          'aria-label': `Прибрати «${dw}»`, title: 'Прибрати',
          onclick: () => {
            const snap = [...w.dictionary]; w.dictionary.splice(idx, 1); touch(); paintDict();
            toast(`«${dw}» прибрано`, 'Скасувати', () => { w.dictionary.splice(0, w.dictionary.length, ...snap); touch(); paintDict(); });
          }
        }, '✕'))),
      el('input', {
        class: 'ed-inline-input dict-add', placeholder: '+ слово, Enter', 'aria-label': 'Додати слово до словника',
        onkeydown: e => {
          if (e.key === 'Enter' && e.target.value.trim()) {
            const v = e.target.value.trim().toLowerCase();
            if (w.dictionary.includes(v)) { toast(`«${v}» уже є у словнику`); return; }
            w.dictionary.push(v);
            e.target.value = ''; touch(); paintDict(true);
          }
        }
      }));
    if (focusAdd) chipsBox.querySelector('input')?.focus();
  };
  paintDict();

  doc.append(
    el('div', { class: 'section-head' }, el('h1', {}, 'Слово дня')),
    el('div', { class: 'word-hero' }, tiles, wordInp),
    el('div', { class: 'clean-field' },
      el('label', { class: 'clean-label' }, 'Підказка'),
      el('input', { class: 'clean-input', value: w.hint || '', placeholder: 'Необов\'язкова підказка…', oninput: e => { w.hint = e.target.value; touch(); } })),
    el('div', { class: 'clean-field' },
      el('label', { class: 'clean-label' }, 'Пояснення вибору'),
      el('textarea', { class: 'clean-area', oninput: e => { w.why = e.target.value; touch(); } }, w.why || '')),
    el('div', { class: 'clean-field' },
      dictLbl,
      chipsBox));
}

// ── RIGHT PANEL (Stable: Чат / Перевірка / Версії) ──
function hl(text, q) {
  if (!q) return text;
  return text.split(new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i')).map((p, i) => i % 2 ? el('mark', {}, p) : p);
}

function renderRight() {
  const host = $('#rside-content'); if (!host) return;
  $('#cnt-chat').textContent = MSG.length || '';
  const bad = CHECK.filter(x => x.level !== 'info').length;
  const cc = $('#cnt-check');
  cc.textContent = bad || '';
  cc.className = 'cnt' + (bad ? ' warn' : '');

  if (state.rtab === 'chat') {
    const qInp = el('input', {
      class: 'search-input', placeholder: 'Пошук у чаті…', value: CS.q,
      oninput: e => { CS.q = e.target.value.trim().toLowerCase(); drawChatList(); }
    });
    const list = el('div', { class: 'rbody', id: 'chat-list' });
    const foot = el('div', { class: 'sfoot', id: 'chat-foot' });
    const bar = el('div', { class: 'sfilters' });
    const active = () => (CS.media ? 1 : 0) + (CS.noreply ? 1 : 0);
    const paintBar = () => {
      const fb = filterBtn(active(), 'Фільтр', e => popMenu(e.currentTarget, () => [
        { label: 'Медіа', checked: CS.media, keep: true, run: () => { CS.media = !CS.media; drawChatList(); syncFb(); } },
        { label: 'Без відповідей', checked: CS.noreply, keep: true, run: () => { CS.noreply = !CS.noreply; drawChatList(); syncFb(); } },
        '-',
        { label: 'Скинути', disabled: !active(), keep: true, run: () => { CS.media = CS.noreply = false; drawChatList(); syncFb(); } }
      ]));
      bar.replaceChildren(qInp, fb);
    };
    // update the counter without recreating the button (the open menu is anchored to it)
    const syncFb = () => {
      const fb = bar.querySelector('.filter-btn'), n = active();
      fb.classList.toggle('is-active', !!n);
      fb.title = n ? `Фільтр: активних ${n}` : 'Фільтр';
      fb.querySelector('.filter-count')?.remove();
      if (n) fb.append(el('span', { class: 'filter-count', 'aria-hidden': 'true' }, String(n)));
    };
    paintBar();
    host.replaceChildren(bar, list, foot);
    drawChatList();
  } else if (state.rtab === 'check') {
    const list = el('div', { class: 'rbody' },
      ...(CHECK.length ? CHECK.map(x => el('button', { class: 'iss-row', onclick: () => goToIssue(x) },
        el('span', { class: 'iss-dot ' + x.level }),
        el('div', {}, x.text, el('small', {}, blocks.find(b => b.id === x.block)?.title || ''))))
        : [el('div', { class: 'empty-state' }, 'Зауважень немає.')]));
    const foot = el('div', { class: 'sfoot' },
      el('span', { class: 'ro' }, 'Оновлюється автоматично'),
      el('button', { class: 'btn-ghost', onclick: refreshCheck }, 'Перевірити'));
    host.replaceChildren(list, foot);
  } else {
    const list = el('div', { class: 'rbody' }, el('div', { class: 'empty-state' }, 'Завантаження…'));
    host.replaceChildren(list);
    if (date && api()) {
      api().backups(date).then(vers => {
        list.replaceChildren(...(vers.length ? vers.map(v => el('div', { class: 'ver-row' },
          el('div', {}, el('b', {}, v.time), el('small', {}, `${v.title} · ${v.articles} ст.`)),
          el('button', {
            class: 'btn-ghost', onclick: async () => {
              if (!(await askConfirm('Відновити версію?', `Випуск повернеться до стану від ${v.time}. Поточний стан збережеться у версіях.`, 'Відновити'))) return;
              if (dirty && !(await save())) return;
              const r = await api().restore(date, v.name);
              if (r.error) return toast(r.error);
              await load(date, true); toast('Версію відновлено');
            }
          }, 'Відновити')))
          : [el('div', { class: 'empty-state' }, 'Збережених версій ще немає.')]));
      });
    }
  }
}

function drawChatList() {
  const list = $('#chat-list'); if (!list) return;
  const rows = MSG.filter(m =>
    (!CS.media || (m.media_id && !m.fwd)) &&
    (!CS.noreply || !m.replies) &&
    (!CS.q || m.text.toLowerCase().includes(CS.q) || m.sender.toLowerCase().includes(CS.q)));
  const view = rows.slice(0, CS.limit);
  const pickMode = state.pickingQuoteIdx !== null;

  list.replaceChildren(
    ...view.map(m => {
      const r = m.reply && MSGMAP.get(m.reply);
      const node = kbClick(el('div', {
        class: 'chat-msg' + (m.fwd ? ' fwd' : '') + (CS.sel.has(m.id) ? ' sel' : '') + (pickMode ? ' pickable' : ''),
        draggable: 'true', role: 'button', 'aria-pressed': pickMode ? false : String(CS.sel.has(m.id)),
        onclick: () => {
          if (pickMode) {
            const b = blocks.find(x => x.id === 'quotes'), arr = itemsOf(b), q = arr[state.pickingQuoteIdx];
            if (q) {
              q.message_id = m.id; q.sender = m.sender; q.time = m.time; q.text = quoteOf(m);
              state.pickingQuoteIdx = null;
              saveList(b, arr); renderMain(); renderRight(); toast('Цитату замінено');
            }
            return;
          }
          CS.sel.has(m.id) ? CS.sel.delete(m.id) : CS.sel.set(m.id, m);
          node.classList.toggle('sel', CS.sel.has(m.id));
          node.setAttribute('aria-pressed', String(CS.sel.has(m.id)));
          drawChatFoot();
        }
      },
        r ? el('div', { class: 'chat-rep' }, `↪ ${r.sender}: ${plain(r.text)}`) : null,
        el('div', { class: 'chat-msg-head' }, el('span', { class: 'chat-author' }, m.fwd ? `↪ ${m.fwd}` : m.sender), el('span', { class: 'chat-time' }, m.time)),
        m.media_id ? lazyChip(m.media_id, 'mthumb') : null,
        m.desc ? el('span', { class: 'chat-desc' }, 'ШІ: ' + m.desc) : null,
        quoteOf(m) ? el('div', { style: 'white-space:pre-wrap' }, hl(quoteOf(m), CS.q)) : null));
      node.addEventListener('dragstart', e => {
        e.dataTransfer.setData('application/x-msg', String(m.id));
        const t = quoteOf(m); if (t) e.dataTransfer.setData('text/plain', `«${t}»`);
      });
      return node;
    }),
    rows.length > view.length ? el('button', { class: 'btn-ghost more-btn', onclick: () => { CS.limit += 300; drawChatList(); } }, `Показати ще (${rows.length - view.length})`) : null,
    !rows.length ? el('div', { class: 'empty-state' }, 'Нічого не знайдено.') : null);
  drawChatFoot();
}

function drawChatFoot() {
  const foot = $('#chat-foot'); if (!foot) return;
  const ms = [...CS.sel.values()].sort((a, b) => a.id - b.id);
  const withText = ms.filter(m => quoteOf(m));
  const withMedia = ms.filter(m => m.media_id && !m.fwd);
  const canInsert = !!activeEditor?.instance;
  foot.replaceChildren(
    el('span', { class: 'ro' }, ms.length ? `Вибрано: ${ms.length}` : 'Клікніть повідомлення'),
    ms.length ? el('button', { class: 'btn-ghost subtle', onclick: () => { CS.sel.clear(); drawChatList(); } }, 'Скинути') : null,
    withText.length && canInsert ? el('button', {
      class: 'btn-ghost', onclick: () => {
        const txt = withText.map(m => `«${quoteOf(m)}»`).join(' ');
        activeEditor.instance.blocks.insert('paragraph', { text: esc(txt) });
        CS.sel.clear(); drawChatList(); toast('Цитату вставлено');
      }
    }, 'Вставити цитату') : null,
    withMedia.length && activeEditor?.allowMedia ? el('button', {
      class: 'btn-ghost', onclick: () => {
        withMedia.forEach(m => activeEditor.instance.blocks.insert('chatMedia', { media_id: m.media_id, caption: '' }));
        CS.sel.clear(); drawChatList(); toast('Медіа вставлено в текст');
      }
    }, 'Медіа в текст') : null,
    ms.length > 1 ? el('button', { class: 'btn-primary', onclick: () => articleFromIds(ms.map(m => m.id)) }, 'Стаття з фрагмента') : null);
}

// ── CHECK & NAVIGATION ──
async function refreshCheck() {
  if (!P?.content || !api()) { CHECK = []; return; }
  CHECK = await api().check(date, P);
  renderTree();
  renderRight();
}
function goToIssue(x) {
  if (!x.block || !blocks.some(b => b.id === x.block)) return;
  const b = blocks.find(z => z.id === x.block);
  openView((b?.list || b?.strings) && x.item != null ? `${x.block}::${x.item}` : x.block);
}

// ── MODALS (Pick messages, Regen, New Issue, Fragment) ──
function pickMessages(opt, done) {
  const d = $('#dlg'); d.className = 'sheet';
  const st = { q: '', who: '', media: !!opt.media, limit: 250 };
  const chosen = new Map();
  const counts = new Map(); MSG.forEach(m => counts.set(m.sender, (counts.get(m.sender) || 0) + 1));
  const authors = [...counts].sort((a, b) => b[1] - a[1]);
  const q = el('input', { class: 'search-input', placeholder: 'Пошук за словом або автором…', oninput: e => { st.q = e.target.value.trim().toLowerCase(); draw(); } });
  const active = () => (st.who ? 1 : 0) + (st.media ? 1 : 0);
  const fb = filterBtn(0, 'Фільтр', e => popMenu(e.currentTarget, () => [
    { label: 'Медіа', checked: st.media, keep: true, run: () => { st.media = !st.media; draw(); } },
    '-',
    { section: 'Автор' },
    { label: 'Усі', checked: !st.who, keep: true, run: () => { st.who = ''; draw(); } },
    ...authors.map(([n, c]) => ({ label: n, note: String(c), checked: st.who === n, keep: true, run: () => { st.who = st.who === n ? '' : n; draw(); } })),
    '-',
    { label: 'Скинути', disabled: !active(), keep: true, run: () => { st.who = ''; st.media = false; draw(); } }
  ]));
  const syncFb = () => {
    const n = active();
    fb.classList.toggle('is-active', !!n);
    fb.title = n ? `Фільтр: ${[st.who, st.media ? 'медіа' : ''].filter(Boolean).join(', ')}` : 'Фільтр';
    fb.querySelector('.filter-count')?.remove();
    if (n) fb.append(el('span', { class: 'filter-count', 'aria-hidden': 'true' }, String(n)));
  };
  const list = el('div', { class: 'msgs' }), tray = el('div', { class: 'tray' }), cnt = el('span', { class: 'ro' });
  const goBtn = el('button', { class: 'btn-primary', disabled: true, onclick: () => { d.close(); done([...chosen.values()]); } }, opt.goLabel || 'Додати');
  const rows = () => MSG.filter(m => (!st.media || (m.media_id && !m.fwd)) && (!st.who || m.sender === st.who) && (!st.q || m.text.toLowerCase().includes(st.q) || m.sender.toLowerCase().includes(st.q)));
  const upTray = () => {
    tray.replaceChildren(...[...chosen.values()].map(m => el('span', { class: 'fchip' }, `${m.time} ${m.sender}`,
      el('button', { 'aria-label': 'Прибрати з вибору', onclick: () => { chosen.delete(m.id); upTray(); draw(); } }, '✕'))));
    goBtn.disabled = !chosen.size;
  };
  function draw() {
    const rs = rows(), view = rs.slice(0, st.limit);
    cnt.textContent = `${rs.length} повідомлень`;
    syncFb();
    list.replaceChildren(...view.map(m => kbClick(el('div', {
      class: 'chat-msg' + (chosen.has(m.id) ? ' sel' : '') + (opt.used?.has(m.id) ? ' used' : ''),
      role: 'button',
      onclick: () => {
        if (!opt.multi) { d.close(); return done([m]); }
        chosen.has(m.id) ? chosen.delete(m.id) : chosen.set(m.id, m);
        upTray(); draw();
      }
    },
      el('div', { class: 'chat-msg-head' },
        el('span', {}, el('span', { class: 'chat-author' }, m.sender), opt.used?.has(m.id) ? el('span', { class: 'used-tag' }, '· вже додано') : null),
        el('span', { class: 'chat-time' }, m.time)),
      m.media_id ? lazyChip(m.media_id, 'mthumb') : null,
      el('div', {}, hl(quoteOf(m), st.q))))),
      rs.length > view.length ? el('button', { class: 'btn-ghost more-btn', onclick: () => { st.limit += 250; draw(); } }, `Показати ще (${rs.length - view.length})`) : null);
  }
  d.replaceChildren(
    el('div', { class: 'sh' },
      el('div', { class: 'sh-top' }, el('h3', {}, opt.title || (opt.media ? 'Оберіть медіа' : 'Оберіть повідомлення')), cnt, el('button', { class: 'icon-btn', title: 'Закрити', 'aria-label': 'Закрити', onclick: () => d.close() }, '✕')),
      el('div', { class: 'search-row' }, q, fb)),
    list,
    el('div', { class: 'ft' }, opt.multi ? tray : el('span', { class: 'ro', style: 'flex:1' }, 'Клікніть на повідомлення'),
      el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Закрити'), ...(opt.multi ? [goBtn] : [])));
  d.addEventListener('close', closeMenu, { once: true });
  d.showModal(); draw(); q.focus();
}

function fragmentUI() {
  pickMessages({ multi: true, title: 'Оберіть усі повідомлення, з яких писати статтю', goLabel: 'Далі' }, ms => articleFromIds(ms.map(m => m.id)));
}

function articleFromIds(raw) {
  const ids = [...raw].sort((a, b) => a - b);
  const d = $('#dlg'); d.className = '';
  const hint = el('input', { type: 'text', placeholder: 'Побажання (необов\'язково)…' });
  const goBtn = el('button', { class: 'btn-primary', onclick: run }, 'Написати статтю');
  d.replaceChildren(el('h3', {}, 'Стаття з фрагмента чату'), hint,
    el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Скасувати'), goBtn));
  d.showModal(); hint.focus();
  async function run() {
    if (dirty && !(await save())) return;
    goBtn.disabled = true; goBtn.textContent = 'Модель пише…';
    const r = await api().article_from(date, ids, hint.value, P);
    if (r.error) { goBtn.disabled = false; goBtn.textContent = 'Спробувати ще'; return toast(r.error); }
    P.content.articles ||= []; P.content.articles.push(r.article);
    d.close(); touch(); CS.sel.clear();
    const b = blocks.find(x => x.id === 'news');
    openView(`news::${itemsOf(b).length - 1}`);
    toast('Статтю додано');
  }
}

async function regenUI(path, fields) {
  if (!(await save())) return;
  const d = $('#dlg'); d.className = '';
  const hint = el('input', { type: 'text', placeholder: 'Побажання (необов\'язково): «коротше», «більше цитат»…' });
  const goBtn = el('button', { class: 'btn-primary', onclick: run }, 'Згенерувати');
  d.replaceChildren(el('h3', {}, 'Перегенерувати новину'), hint,
    el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Скасувати'), goBtn));
  d.showModal(); hint.focus();
  async function run() {
    goBtn.disabled = true; goBtn.textContent = 'Модель пише…';
    const r = await api().regen(date, path, hint.value);
    if (r.error) { goBtn.disabled = false; goBtn.textContent = 'Спробувати ще'; return toast(r.error); }
    const labels = Object.fromEntries((fields || []).map(f => [f.key, f.label]));
    const keys = Object.keys(r.new).filter(k => JSON.stringify(r.new[k]) !== JSON.stringify(r.old[k]) && k !== 'cover_media_id');
    const rowsEl = keys.map(k => el('div', { class: 'diff' },
      el('input', { type: 'checkbox', checked: true, 'data-k': k }),
      el('div', {}, el('b', {}, (labels[k] || k) + ' — було'), String(r.old[k] ?? '')),
      el('div', { class: 'new' }, el('b', {}, 'стало'), String(r.new[k] ?? ''))));
    d.replaceChildren(el('h3', {}, 'Що прийняти?'), ...(rowsEl.length ? rowsEl : [el('p', {}, 'Без змін.')]),
      el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Відхилити'),
        el('button', {
          class: 'btn-primary', onclick: () => {
            const node = getIn(P, path);
            d.querySelectorAll('input[data-k]:checked').forEach(c => {
              node[c.dataset.k] = r.new[c.dataset.k];
              if (c.dataset.k === 'body') delete node.body_blocks;
            });
            touch(); d.close(); openView(state.view);
          }
        }, 'Застосувати')));
  }
}

async function blockRegenUI(b) {
  if (!(await save())) return;
  const d = $('#dlg'); d.className = '';
  const hint = el('input', { type: 'text', placeholder: 'Побажання (необов\'язково)…' });
  const goBtn = el('button', { class: 'btn-primary', onclick: run }, 'Згенерувати');
  d.replaceChildren(el('h3', {}, `${b.title}: перегенерувати`), hint,
    el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Скасувати'), goBtn));
  d.showModal(); hint.focus();
  async function run() {
    goBtn.disabled = true; goBtn.textContent = 'Модель пише…';
    const r = await api().regen_block(date, b.id, hint.value, P);
    if (r.error) { goBtn.disabled = false; goBtn.textContent = 'Спробувати ще'; return toast(r.error); }
    const fmt = v => Array.isArray(v) ? el('ol', {}, v.map(x => el('li', {}, plain(x)))) : el('p', {}, typeof v === 'object' ? JSON.stringify(v) : plain(v));
    const apply = v => { setIn(P, r.path, v); touch(); d.close(); renderTree(); renderMain(); toast('Оновлено'); };
    d.replaceChildren(el('h3', {}, 'Що прийняти?'),
      el('div', { class: 'cmp' }, el('div', { class: 'col' }, el('b', {}, 'Було'), fmt(r.old)), el('div', { class: 'col new' }, el('b', {}, 'Стало'), fmt(r.new))),
      el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost', onclick: () => d.close() }, 'Відхилити'),
        Array.isArray(r.new) ? el('button', { class: 'btn-ghost', onclick: () => apply([...(Array.isArray(r.old) ? r.old : []), ...r.new]) }, 'Додати') : null,
        el('button', { class: 'btn-primary', onclick: () => apply(r.new) }, 'Замінити')));
  }
}

const GEN_WARN = 'Генерація перезапише весь випуск. Поточну версію буде збережено у «Версіях».';

function openNewIssueModal(preset) {
  const d = $('#dlg'); d.className = '';
  const inp = el('input', { type: 'date', value: preset || localISO(), 'aria-label': 'Дата випуску' });
  const info = el('p', { class: 'dlg-hint', role: 'status' });
  const emptyBtn = el('button', { class: 'btn-ghost' });
  const genBtn = el('button', { class: 'btn-primary' });
  // Labels say exactly what will happen for the chosen date
  const sync = () => {
    const have = DS.find(x => x.date === inp.value);
    if (have?.paper) {
      info.textContent = 'На цю дату газета вже є.';
      emptyBtn.textContent = 'Відкрити'; genBtn.textContent = 'Перегенерувати…';
    } else if (have?.chat) {
      info.textContent = 'Чат за цю дату вже експортовано.';
      emptyBtn.textContent = 'Створити порожній'; genBtn.textContent = 'Згенерувати моделлю';
    } else {
      info.textContent = 'Чату за цю дату ще немає — спершу буде експортовано чат.';
      emptyBtn.textContent = 'Експорт чату + порожній'; genBtn.textContent = 'Експорт чату + генерація';
    }
    emptyBtn.disabled = genBtn.disabled = !inp.value;
  };
  inp.addEventListener('input', sync);
  const make = gen => async () => {
    const dt = inp.value; if (!dt) return;
    const have = (await api().dates()).find(x => x.date === dt);
    if (have?.paper && gen && !(await askConfirm('Перегенерувати випуск?', GEN_WARN, 'Перегенерувати', true))) return;
    if (dirty && !(await save())) return;
    d.close();
    const proceed = async () => {
      if (gen) return runStep('generate', dt);
      const r = await api().new_issue(dt);
      if (r.error) return toast(r.error);
      await refreshDates(); await openIssue(dt);
    };
    if (have?.paper && !gen) return openIssue(dt);
    if (have?.chat) return proceed();
    chain = proceed; runStep('export', dt);
  };
  emptyBtn.onclick = make(false);
  genBtn.onclick = make(true);
  sync();
  d.replaceChildren(el('h3', {}, 'Новий випуск'), el('label', { class: 'clean-label' }, 'Дата випуску'), inp, info,
    el('div', { class: 'dlg-btns' }, el('button', { class: 'btn-ghost subtle', onclick: () => d.close() }, 'Скасувати'),
      emptyBtn, genBtn));
  d.showModal();
}

// ── PIPELINE STEPS & BROWSER OPEN ──
const logEl = $('#log');
const setRun = (step, on) => $$('[data-step]').forEach(b => { b.disabled = on; b.classList.toggle('run', on && b.dataset.step === step); });
window.EDITOR = {
  log(line) { logEl.append(line + '\n'); logEl.scrollTop = logEl.scrollHeight; toggleLog(true); },
  async done(step, rc) {
    setRun(step, false);
    this.log(rc === 0 ? `— ${step}: готово —` : `— ${step}: помилка (${rc}) —`);
    toast(rc === 0 ? `✓ ${step}: готово` : `⚠ ${step}: помилка`);
    const run = running, next = chain; chain = null;
    if (rc !== 0 || !run) return;
    if (next) return next();
    await refreshDates();
    if (step === 'generate') await openIssue(run.date);
  }
};

async function runStep(step, d) {
  if (dirty && !(await save())) return;
  setRun(step, true); logEl.textContent = ''; EDITOR.log(`— ${step} ${d} —`);
  running = { step, date: d };
  const r = await api().run(step, d, BUILD.quick, (d === date ? P?.template : '') || '');
  if (r?.error) { EDITOR.log(r.error); setRun(step, false); }
}

// pywebview does not open new windows (window.open / blob URL) — the system browser is opened from Python
$('#open-browser-btn').onclick = async () => {
  if (!date || !api()) return;
  const r = await api().open_paper(date);
  if (r?.error) toast(r.error);
};

// ── DATA LOADING & BOOT ──
async function refreshDates() {
  DS = await api().dates();
  if (DS.length && !state.calInit) {
    state.calInit = true;
    const latest = [...DS].sort((a, b) => b.date.localeCompare(a.date))[0].date;
    const dt = new Date(latest + 'T12:00');
    state.calYear = dt.getFullYear();
    state.calMonth = dt.getMonth();
  }
  if (state.screen === 'launcher') renderLauncher();
  return DS;
}

async function refreshTemplates() {
  try { TEMPLATES = (await api().templates()) || []; } catch { TEMPLATES = []; }
  syncBuildBtn();
  return TEMPLATES;
}

async function load(d, keepView = false) {
  clearTimeout(saveTimer);
  await destroyActiveEditor();
  date = d;
  $('#crumb-cur').textContent = 'Випуск · ' + fmtDate(d);
  P = await api().load(d);
  MSG = await api().messages(d);
  MSGMAP = new Map(MSG.map(m => [m.id, m]));
  indexChat();
  CS.sel.clear(); CS.limit = 300; CHECK = []; state.pickingQuoteIdx = null;
  SENDERS = [...new Set(MSG.map(m => m.sender))].sort();
  $('#senders').replaceChildren(...SENDERS.map(s => el('option', { value: s })));
  dirty = false; setStatus(P ? 'saved' : '');
  if (!P) {
    blocks = []; renderTree(); renderMain(); renderRight();
    return;
  }
  buildBlocks();
  fillRubrics();
  if (!keepView) state.view = blocks.some(b => b.id === 'news') ? 'news' : blocks[0]?.id;
  renderTree();
  renderMain();
  renderRight();
  refreshCheck();
}

function fillRubrics() {
  const set = new Set(['Головне', 'Новини']);
  itemsOf(blocks.find(x => x.id === 'news')).forEach(a => a?.rubric && set.add(a.rubric));
  $('#rubric-list').replaceChildren(...[...set].map(r => el('option', { value: r })));
}

// Plain textareas grow with their content instead of showing a resize grip
document.addEventListener('input', e => { if (e.target.matches?.('textarea.clean-area')) autoGrow(e.target); });
const growAreas = root => requestAnimationFrame(() => root.querySelectorAll('textarea.clean-area').forEach(autoGrow));

// ── STATIC EVENTS ──
// Side panels: on narrow windows they overlay the editor, so only one is open at a time
const NARROW = matchMedia('(max-width: 1050px)');
function setPanel(side, open) {
  $(`#sidebar-${side}`).classList.toggle('collapsed', !open);
  $(`#btn-${side}`).classList.toggle('active', open);
  $(`#btn-${side}`).setAttribute('aria-expanded', String(open));
  if (open && NARROW.matches) setPanel(side === 'left' ? 'right' : 'left', false);
}
const panelOpen = side => !$(`#sidebar-${side}`).classList.contains('collapsed');
$('#btn-left').onclick = () => setPanel('left', !panelOpen('left'));
$('#btn-right').onclick = () => setPanel('right', !panelOpen('right'));
const syncNarrow = () => { if (NARROW.matches) { setPanel('left', false); setPanel('right', false); } else { setPanel('left', true); setPanel('right', true); } };
NARROW.addEventListener('change', syncNarrow);
syncNarrow();
$('#main').addEventListener('mousedown', () => { if (NARROW.matches) { setPanel('left', false); setPanel('right', false); } });
$('#btn-back-launcher').onclick = async () => { if (dirty && !(await save())) return; showLauncher(); };
$('#launcher-new-btn').onclick = () => openNewIssueModal();
$('#newbtn').onclick = () => { closeMenu(); openNewIssueModal(); };
$('#buildset').onclick = () => { closeMenu(); if (P) openView('issue'); };

$$('#launcher-seg button').forEach(b => b.onclick = () => {
  state.issueMode = b.dataset.imode;
  $$('#launcher-seg button').forEach(x => x.classList.toggle('active', x === b));
  renderLauncher();
});

$$('.rtabs button').forEach(b => b.onclick = () => {
  state.rtab = b.dataset.rtab;
  $$('.rtabs button').forEach(x => x.classList.toggle('active', x === b));
  renderRight();
});

$('#morebtn').onclick = e => {
  e.stopPropagation();
  const m = $('#moremenu'), show = m.hidden;
  closeMenu();
  e.currentTarget.setAttribute('aria-expanded', String(show));
  e.currentTarget.classList.toggle('is-open', show);
  if (show) {
    const r = e.currentTarget.getBoundingClientRect();
    m.style.top = (r.bottom + 6) + 'px';
    m.style.left = Math.max(8, r.right - 230) + 'px';
    m.hidden = false;
  }
};
$('#moremenu').addEventListener('mousedown', e => e.stopPropagation());
$$('[data-step]').forEach(b => b.addEventListener('click', async () => {
  closeMenu();
  const step = b.dataset.step; if (!date) return;
  if (step === 'generate' && P && !(await askConfirm('Перегенерувати випуск?', GEN_WARN, 'Перегенерувати', true))) return;
  runStep(step, date);
}));

function toggleLog(force) {
  const o = $('#lg').classList.toggle('open', force);
  $('#lgbtn').textContent = (o ? '▾' : '▸') + ' Журнал кроків';
  $('#lgbtn').setAttribute('aria-expanded', String(o));
}
$('#lgbtn').onclick = () => toggleLog();
$('#logbtn2').onclick = () => { closeMenu(); toggleLog(true); };

addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
  if (e.key === 'Escape') closeMenu();
});

window.addEventListener('pywebviewready', async () => {
  await libsReady;
  if (!window.EditorJS) console.warn('Editor.js недоступний — текст редагується як звичайний текст. Запустіть: python tools/fetch_editorjs.py');
  S = await api().schema();
  await refreshTemplates();
  await refreshDates();
  showLauncher();
});
