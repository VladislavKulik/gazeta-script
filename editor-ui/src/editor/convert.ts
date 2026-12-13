// Конвертер форматов документа статьи.
//
// Загрузка (мягко): doc_blocks (BlockNote) → body_blocks (Editor.js, в т.ч. старые articleTitle/articleLead) → body (строка).
// Первым блоком всегда H1 из title; media_ids, которых нет в тексте, добавляются блоками chatMedia
// (обложка — сразу после заголовка, остальные — в конец).
//
// Сохранение: title ← первый H1; lead ← обрезанный первый абзац; body ← плоский текст / markdown
// (тот же формат, что писал старый редактор: по нему render.py строит абзацы и идёт проверка цитат);
// media_ids ← блоки chatMedia по порядку; doc_blocks ← BlockNote без заголовка; body_blocks ← то же
// в формате Editor.js (старый редактор и всё, что читает body_blocks, продолжают работать).

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Styles = { bold?: true; italic?: true; underline?: true; strike?: true; code?: true }
export interface StyledText {
  type: 'text'
  text: string
  styles: Styles
}
export interface LinkInline {
  type: 'link'
  href: string
  content: StyledText[]
}
export type Inline = StyledText | LinkInline

export interface TableContent {
  type: 'tableContent'
  rows: { cells: (Inline[] | { type: 'tableCell'; content: Inline[] })[] }[]
  headerRows?: number
  [k: string]: unknown
}

export interface BNBlock {
  id?: string
  type: string
  props?: Record<string, any>
  content?: Inline[] | TableContent | string
  children?: BNBlock[]
}

export interface EJBlock {
  id?: string
  type: string
  data: Record<string, any>
}

const rid = () => Math.random().toString(36).slice(2, 12)

// ── inline: markdown-строка ↔ BlockNote ──

/** «**жирний**» / «*курсив*» → styled text (правила как у render.inline_marks) */
export function mdToInline(s: string): Inline[] {
  const out: Inline[] = []
  const re = /\*\*(.+?)\*\*|(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)|\[([^\]]+)\]\(([^)\s]+)\)/g
  let last = 0
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push({ type: 'text', text: s.slice(last, m.index), styles: {} })
    if (m[1] !== undefined) out.push({ type: 'text', text: m[1], styles: { bold: true } })
    else if (m[2] !== undefined) out.push({ type: 'text', text: m[2], styles: { italic: true } })
    else out.push({ type: 'link', href: m[4], content: [{ type: 'text', text: m[3], styles: {} }] })
    last = m.index! + m[0].length
  }
  if (last < s.length) out.push({ type: 'text', text: s.slice(last), styles: {} })
  return out.filter(x => x.type === 'link' || x.text)
}

const wrapMd = (t: string, st: Styles) => {
  if (!t.trim()) return t
  // пробелы — снаружи маркеров, иначе «** текст**» не распознается
  const [, lead, core, trail] = t.match(/^(\s*)([\s\S]*?)(\s*)$/)!
  let c = core
  if (st.italic) c = `*${c}*`
  if (st.bold) c = `**${c}**`
  return lead + c + trail
}

export function inlineToMd(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Inline[])
    .map(n => (n.type === 'link' ? `[${inlineToMd(n.content)}](${n.href})` : wrapMd(n.text ?? '', n.styles ?? {})))
    .join('')
}

export function inlineToPlain(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Inline[]).map(n => (n.type === 'link' ? inlineToPlain(n.content) : (n.text ?? ''))).join('')
}

// ── inline: HTML Editor.js ↔ BlockNote ──

export function htmlToInline(html: string): Inline[] {
  const box = document.createElement('div')
  box.innerHTML = html || ''
  const out: Inline[] = []
  const walk = (n: Node, st: Styles, href?: string) => {
    if (n.nodeType === 3) {
      const text = (n.nodeValue ?? '').replace(/ /g, ' ')
      if (!text) return
      const t: StyledText = { type: 'text', text, styles: { ...st } }
      if (href) {
        const prev = out[out.length - 1]
        if (prev?.type === 'link' && prev.href === href) prev.content.push(t)
        else out.push({ type: 'link', href, content: [t] })
      } else out.push(t)
      return
    }
    const el = n as HTMLElement
    const name = el.nodeName
    if (name === 'BR') return walk(document.createTextNode('\n'), st, href)
    const next: Styles = { ...st }
    if (name === 'B' || name === 'STRONG') next.bold = true
    if (name === 'I' || name === 'EM') next.italic = true
    if (name === 'U') next.underline = true
    if (name === 'S' || name === 'STRIKE' || name === 'DEL') next.strike = true
    if (name === 'CODE') next.code = true
    const h = name === 'A' ? el.getAttribute('href') || undefined : href
    el.childNodes.forEach(c => walk(c, next, h))
  }
  box.childNodes.forEach(c => walk(c, {}))
  return out
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function inlineToHtml(content: unknown): string {
  if (typeof content === 'string') return esc(content)
  if (!Array.isArray(content)) return ''
  return (content as Inline[])
    .map(n => {
      if (n.type === 'link') return `<a href="${esc(n.href)}">${inlineToHtml(n.content)}</a>`
      let t = esc(n.text ?? '').replace(/\n/g, '<br>')
      if (n.styles?.italic) t = `<i>${t}</i>`
      if (n.styles?.bold) t = `<b>${t}</b>`
      return t
    })
    .join('')
}

// ── блоки ──

export const para = (content: Inline[] = []): BNBlock => ({ type: 'paragraph', content })
export const h1 = (text: string): BNBlock => ({ type: 'heading', props: { level: 1 }, content: text ? [{ type: 'text', text, styles: {} }] : [] })
export const mediaBlock = (media_id: string, caption = ''): BNBlock => ({ type: 'chatMedia', props: { media_id, caption } })

/** Строка body → абзацы (по переводам строк, как render.paragraphs) с **жирным** / *курсивом* */
export function textToDoc(text: string): BNBlock[] {
  return String(text || '')
    .split(/\n+/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => para(mdToInline(p)))
}

const listItemText = (it: any): string => (typeof it === 'string' ? it : (it?.content ?? it?.text ?? ''))

function ejListItems(items: any[], kind: string): BNBlock[] {
  return (items || []).map(it => ({
    type: kind,
    content: htmlToInline(listItemText(it)),
    children: Array.isArray(it?.items) && it.items.length ? ejListItems(it.items, kind) : [],
  }))
}

/** Editor.js → BlockNote. Заголовок (articleTitle / H1) и лид отбрасываются — их место занимает H1 из title. */
export function ejToDoc(blocks: EJBlock[]): BNBlock[] {
  const out: BNBlock[] = []
  for (const b of blocks || []) {
    const d = b?.data ?? {}
    switch (b?.type) {
      case 'articleTitle':
      case 'articleLead':
      case 'lead':
        break
      case 'paragraph':
        out.push(para(htmlToInline(d.text ?? '')))
        break
      case 'header':
        if ((d.level ?? 2) <= 1) break
        out.push({ type: 'heading', props: { level: Math.min(3, d.level ?? 2) }, content: htmlToInline(d.text ?? '') })
        break
      case 'list':
      case 'checklist':
        out.push(...ejListItems(d.items ?? [], d.style === 'ordered' ? 'numberedListItem' : 'bulletListItem'))
        break
      case 'quote': {
        out.push({ type: 'quote', content: htmlToInline(d.text ?? '') })
        // у BlockNote у цитати немає підпису — автор окремим рядком під нею (сама цитата лишається як у чаті)
        const cap = inlineToPlain(htmlToInline(d.caption ?? '')).trim()
        if (cap) out.push(para([{ type: 'text', text: '— ' + cap, styles: { italic: true } }]))
        break
      }
      case 'table':
        out.push({
          type: 'table',
          content: {
            type: 'tableContent',
            ...(d.withHeadings ? { headerRows: 1 } : {}),
            rows: (d.content ?? []).map((row: string[]) => ({ cells: row.map(cell => htmlToInline(cell ?? '')) })),
          },
        })
        break
      case 'embed':
        out.push({ type: 'embed', props: { url: d.source || d.embed || '', caption: d.caption ?? '' } })
        break
      case 'delimiter':
        out.push({ type: 'divider' })
        break
      case 'chatMedia':
        out.push(mediaBlock(d.media_id ?? '', d.caption ?? ''))
        break
      default:
        if (typeof d.text === 'string' && d.text) out.push(para(htmlToInline(d.text)))
    }
  }
  return out
}

// ── документ → поля статьи ──

const tableRows = (c: unknown): Inline[][][] => {
  const t = c as TableContent
  return (t?.rows ?? []).map(r => r.cells.map(cell => (Array.isArray(cell) ? cell : (cell?.content ?? []))))
}

/** BlockNote → плоский текст / markdown (формат старого blocksToText) */
export function docToText(blocks: BNBlock[]): string {
  const parts: string[] = []
  let n = 0
  const walk = (bs: BNBlock[], depth = 0) => {
    for (const b of bs) {
      if (b.type !== 'numberedListItem') n = depth ? n : 0
      switch (b.type) {
        case 'paragraph':
        case 'heading': {
          const t = inlineToMd(b.content).trim()
          if (t) parts.push(t)
          break
        }
        case 'quote': {
          const t = inlineToMd(b.content).trim()
          if (t) parts.push(/^«.*»$/s.test(t) ? t : `«${t}»`)
          break
        }
        case 'bulletListItem':
          parts.push('• ' + inlineToMd(b.content).trim())
          break
        case 'numberedListItem':
          parts.push(`${++n}. ` + inlineToMd(b.content).trim())
          break
        case 'table':
          parts.push(tableRows(b.content).map(r => r.map(inlineToMd).join(' | ')).join('\n'))
          break
        case 'embed':
          if (b.props?.url) parts.push(String(b.props.url))
          break
      }
      if (b.children?.length) walk(b.children, depth + 1)
    }
  }
  walk(blocks)
  // соседние пункты одного списка — одной группой строк, как в старом формате
  return parts.join('\n\n').replace(/\n\n(?=(• |\d+\. ))/g, '\n')
}

/** BlockNote → Editor.js (для body_blocks) */
export function docToEj(blocks: BNBlock[]): EJBlock[] {
  const out: EJBlock[] = []
  const listItems = (bs: BNBlock[]): any[] =>
    bs.map(b => ({ content: inlineToHtml(b.content), meta: {}, items: listItems((b.children ?? []).filter(c => c.type === b.type)) }))
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    switch (b.type) {
      case 'paragraph':
        out.push({ id: rid(), type: 'paragraph', data: { text: inlineToHtml(b.content) } })
        break
      case 'heading':
        out.push({ id: rid(), type: 'header', data: { text: inlineToHtml(b.content), level: Math.max(2, b.props?.level ?? 2) } })
        break
      case 'quote':
        out.push({ id: rid(), type: 'quote', data: { text: inlineToHtml(b.content), caption: '', alignment: 'left' } })
        break
      case 'bulletListItem':
      case 'numberedListItem': {
        const run: BNBlock[] = []
        while (blocks[i]?.type === b.type) run.push(blocks[i++])
        i--
        out.push({ id: rid(), type: 'list', data: { style: b.type === 'numberedListItem' ? 'ordered' : 'unordered', meta: {}, items: listItems(run) } })
        break
      }
      case 'table': {
        const rows = tableRows(b.content)
        out.push({ id: rid(), type: 'table', data: { withHeadings: !!(b.content as TableContent)?.headerRows, content: rows.map(r => r.map(inlineToHtml)) } })
        break
      }
      case 'embed': {
        const url = String(b.props?.url ?? '')
        out.push({ id: rid(), type: 'embed', data: { service: embedService(url), source: url, embed: embedUrl(url) || url, width: 580, height: 320, caption: b.props?.caption ?? '' } })
        break
      }
      case 'divider':
        out.push({ id: rid(), type: 'delimiter', data: {} })
        break
      case 'chatMedia':
        out.push({ id: rid(), type: 'chatMedia', data: { media_id: b.props?.media_id || null, caption: b.props?.caption ?? '' } })
        break
    }
  }
  return out
}

export const mediaIdsOf = (blocks: BNBlock[]) => {
  const ids: string[] = []
  const walk = (bs: BNBlock[]) =>
    bs.forEach(b => {
      const id = b.type === 'chatMedia' ? b.props?.media_id : null
      if (id && !ids.includes(id)) ids.push(id)
      if (b.children) walk(b.children)
    })
  walk(blocks)
  return ids
}

/** Лид для обратной совместимости: первый абзац без разметки, ~150 символов по границе слова */
export function leadOf(blocks: BNBlock[], max = 150): string {
  const p = blocks.find(b => b.type === 'paragraph' && inlineToPlain(b.content).trim())
  const t = p ? inlineToPlain(p.content).replace(/\s+/g, ' ').trim() : ''
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,;:—–-]+$/, '') + '…'
}

// ── embed: YouTube и др. ──
export function embedUrl(url: string): string | null {
  const u = url.trim()
  let m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/)
  if (m) return `https://www.youtube.com/embed/${m[1]}`
  m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/)
  if (m) return `https://player.vimeo.com/video/${m[1]}`
  m = u.match(/coub\.com\/view\/(\w+)/)
  if (m) return `https://coub.com/embed/${m[1]}`
  return null
}
export const embedService = (url: string) =>
  /youtu/.test(url) ? 'youtube' : /vimeo/.test(url) ? 'vimeo' : /coub/.test(url) ? 'coub' : /twitter|x\.com/.test(url) ? 'twitter' : /instagram/.test(url) ? 'instagram' : 'link'

// ── статья ↔ документ ──

export interface DocSource {
  title?: string
  body?: string
  body_blocks?: unknown
  doc_blocks?: unknown
  media_ids?: string[]
  /** у доп. блоков текст лежит в text, а Editor.js-блоки — в blocks */
  text?: string
  blocks?: unknown
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Тело документа (без заголовка) из любого сохранённого формата. Устаревшие блоки (текст правили
 *  в старом редакторе или перегенерировали) не используются: сверяем их текст с body. */
export function bodyDocOf(src: DocSource, textKey: 'body' | 'text' = 'body'): BNBlock[] {
  const text = String((textKey === 'body' ? src.body : src.text) ?? '')
  const ejKey = textKey === 'body' ? 'body_blocks' : 'blocks'
  const fresh = (bs: BNBlock[]) => !text.trim() || norm(docToText(bs)) === norm(text)
  if (Array.isArray(src.doc_blocks) && src.doc_blocks.length) {
    const d = src.doc_blocks as BNBlock[]
    if (fresh(d)) return d.filter(b => !(b.type === 'heading' && b.props?.level === 1))
  }
  const ej = (src as Record<string, unknown>)[ejKey]
  if (Array.isArray(ej) && ej.length) {
    const d = ejToDoc(ej as EJBlock[]).filter(b => !(b.type === 'heading' && b.props?.level === 1))
    if (!text.trim() || norm(ejToText(ej as EJBlock[])) === norm(text) || fresh(d)) return d
  }
  return textToDoc(text)
}

/** Точная копия blocksToText старого editor.js — чтобы узнать, совпадают ли body_blocks с body */
export function ejToText(blocks: EJBlock[]): string {
  const md = (h: string) => inlineToMd(htmlToInline(h)).trim()
  return (blocks || [])
    .map(b => {
      const d = b?.data ?? {}
      if (b.type === 'paragraph' || b.type === 'header') return md(d.text || '')
      if (b.type === 'quote') return `«${md(d.text || '')}»`
      if (b.type === 'list')
        return (d.items || []).map((it: any, i: number) => (d.style === 'ordered' ? `${i + 1}. ` : '• ') + md(listItemText(it))).join('\n')
      if (b.type === 'table') return (d.content || []).map((row: string[]) => row.map(md).join(' | ')).join('\n')
      if (b.type === 'embed') return d.source || d.embed || ''
      return ''
    })
    .filter(Boolean)
    .join('\n\n')
}

/** Полный документ для редактора: H1 из title + тело + медиа, которых нет в тексте */
export function docOf(src: DocSource, textKey: 'body' | 'text' = 'body', withMedia = true): BNBlock[] {
  let body = bodyDocOf(src, textKey)
  if (!body.length) body = [para()]
  if (!withMedia) return [h1(src.title ?? ''), ...body]
  const inDoc = new Set(mediaIdsOf(body))
  const ids = (src.media_ids ?? []).filter(Boolean)
  const missing = ids.filter(id => !inDoc.has(id))
  const head = ids[0] && missing.includes(ids[0]) ? [mediaBlock(ids[0])] : []
  const tail = missing.filter(id => !(head.length && id === ids[0])).map(id => mediaBlock(id))
  return [h1(src.title ?? ''), ...head, ...body, ...tail]
}

export interface DocFields {
  title: string
  lead: string
  body: string
  media_ids: string[]
  doc_blocks: BNBlock[]
  body_blocks: EJBlock[]
}

/** Документ редактора → поля статьи */
export function fieldsOf(doc: BNBlock[]): DocFields {
  const hIdx = doc.findIndex(b => b.type === 'heading' && b.props?.level === 1)
  let title = ''
  let body = doc
  if (hIdx >= 0) {
    title = inlineToPlain(doc[hIdx].content)
    body = doc.filter((_, i) => i !== hIdx)
  } else {
    const first = doc.find(b => inlineToPlain(b.content).trim())
    title = first ? inlineToPlain(first.content) : ''
  }
  title = title.replace(/\s+/g, ' ').trim()
  const clean = stripIds(body)
  return {
    title,
    lead: leadOf(clean),
    body: docToText(clean),
    media_ids: mediaIdsOf(clean),
    doc_blocks: clean,
    body_blocks: docToEj(clean),
  }
}

/** Убираем id и пустые хвосты — JSON выпуска не раздувается и стабилен между сохранениями */
function stripIds(bs: BNBlock[]): BNBlock[] {
  const out = bs.map(({ id: _id, children, ...b }) => ({ ...b, ...(children?.length ? { children: stripIds(children) } : {}) }))
  while (out.length > 1 && out[out.length - 1].type === 'paragraph' && !inlineToPlain(out[out.length - 1].content).trim()) out.pop()
  return out
}

// ── короткие тексты («Коротко», «Анекдоти»): строка ↔ абзацы с жирным / курсивом ──
export const stringToDoc = (s: string): BNBlock[] => {
  const d = textToDoc(s)
  return d.length ? d : [para()]
}
export const docToString = (doc: BNBlock[]) =>
  doc
    .map(b => inlineToMd(b.content).trim())
    .filter(Boolean)
    .join('\n\n')
