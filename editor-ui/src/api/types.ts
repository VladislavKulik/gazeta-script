// Типы моста window.pywebview.api (класс Api в editor.py) и формата выпуска data/<date>.newspaper.json

export interface DateItem {
  date: string
  paper: boolean
  chat: boolean
}

export interface Template {
  id: string
  name: string
  desc: string
}

export interface IssueInfo {
  auto: number | null
  start: string
}

export interface SchemaField {
  key: string
  label: string
  type: string
  span?: number
  max?: number
  options?: string[]
  [k: string]: unknown
}

export interface SchemaBlock {
  id: string
  title: string
  path: string
  icon?: string
  list?: boolean
  strings?: boolean
  head?: string
  fields?: SchemaField[]
  item_title?: string
  item_sub?: string
  item_tag?: string
  item_who?: string
  item_time?: string
  item_cover?: string
  map?: Record<string, string>
  new?: unknown
  create?: unknown
  regen?: boolean
  hint?: string
}

export interface Schema {
  _help?: string
  blocks: SchemaBlock[]
}

/** Сообщение чата за день (Api.messages) */
export interface ChatMessage {
  id: number
  time: string
  sender: string
  text: string
  media_id: string | null
  kind: string | null
  desc: string | null
  replies: number
  fwd: string | null
  reply: number | null
}

export interface Media {
  kind: string
  data: string | null
  emoji?: string | null
  desc?: string | null
}

export interface Backup {
  name: string
  time: string
  title: string
  articles: number
  kb: number
}

export type CheckLevel = 'error' | 'warn' | 'info' | string

export interface CheckItem {
  level: CheckLevel
  block: string | null
  item: number | null
  text: string
}

export interface Result {
  ok?: boolean
  same?: boolean
  error?: string
  need_export?: boolean
  file?: string
}

/** Выпуск — свободный JSON. Типизируем то, на что опирается редактор; остальное сохраняется как есть. */
export interface Article {
  id?: string
  slug?: string
  rubric?: string
  title?: string
  subtitle?: string
  lead?: string
  body?: string
  body_blocks?: unknown[]
  doc_blocks?: unknown[]
  media_ids?: string[]
  cover_media_id?: string | null
  [k: string]: unknown
}

export interface Paper {
  date?: string
  newspaper_name?: string
  model?: string
  generated_at?: string
  template?: string
  issue?: number
  layout?: { order?: string[]; hidden?: string[] }
  content?: {
    tagline?: string
    headline?: Article
    articles?: Article[]
    [k: string]: unknown
  }
  word?: { word?: string; len?: number; hint?: string; why?: string; dictionary?: string[] }
  [k: string]: unknown
}

export type Step = 'export' | 'generate' | 'render'

export interface RegenResult {
  old?: Article
  new?: Article
  error?: string
}
export interface RegenBlockResult {
  old?: unknown
  new?: unknown
  path?: string
  error?: string
}
export interface ArticleFromResult {
  article?: Article
  error?: string
}

/** Методы Api из editor.py. Python возвращает Promise для каждого вызова. */
export interface EditorApi {
  initial(): Promise<string | null>
  dates(): Promise<DateItem[]>
  templates(): Promise<Template[]>
  issue_info(date: string): Promise<IssueInfo>
  schema(): Promise<Schema>
  load(date: string): Promise<Paper | null>
  save(date: string, paper: Paper): Promise<Result>
  backups(date: string): Promise<Backup[]>
  restore(date: string, name: string): Promise<Result>
  messages(date: string): Promise<ChatMessage[]>
  new_issue(date: string): Promise<Result>
  media_get(date: string, mid: string): Promise<Media | null>
  preview(date: string): Promise<string | null>
  open_paper(date: string): Promise<Result>
  run(step: Step, date: string, quick?: boolean, template?: string): Promise<Result>
  regen(date: string, path: string, hint?: string): Promise<RegenResult>
  regen_block(date: string, block: string, hint?: string, paper?: Paper): Promise<RegenBlockResult>
  check(date: string, paper?: Paper): Promise<CheckItem[]>
  article_from(date: string, ids: number[], hint?: string, paper?: Paper): Promise<ArticleFromResult>
}
