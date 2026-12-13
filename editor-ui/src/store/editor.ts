// Единый Zustand-стор редактора: выпуск, дерево, экраны, чат, проверка, журнал шагов, автосохранение.
import { create } from 'zustand'
import { connectApi, getApi, isMock } from '@/api'
import type { Backup, ChatMessage, CheckItem, DateItem, Paper, Schema, Step, Template } from '@/api'
import { buildBlocks, isListBlock, itemsOf, type TreeBlock } from '@/lib/paper'
import { fmtDate } from '@/lib/text'

export type SaveStatus = '' | 'saved' | 'dirty' | 'saving' | 'err'
export type RightTab = 'chat' | 'check' | 'versions'

export interface Toast {
  id: number
  msg: string
  action?: string
  run?: () => void
}

export interface ConfirmReq {
  title: string
  text: string
  ok: string
  danger?: boolean
  resolve: (v: boolean) => void
}

interface ChatFilter {
  q: string
  media: boolean
  noreply: boolean
  limit: number
}

interface State {
  booted: boolean
  mock: boolean
  bootError: string | null

  screen: 'launcher' | 'workspace'
  issueMode: 'list' | 'cal'
  cal: { year: number; month: number; init: boolean }
  dates: DateItem[]
  templates: Template[]
  schema: Schema | null

  date: string | null
  paper: Paper | null
  blocks: TreeBlock[]
  messages: ChatMessage[]
  msgMap: Map<number, ChatMessage>
  check: CheckItem[]
  backups: Backup[] | null

  view: string
  expanded: Record<string, boolean>
  rtab: RightTab
  panels: { left: boolean; right: boolean }
  pickingQuoteIdx: number | null

  saveStatus: SaveStatus
  dirty: boolean

  chat: ChatFilter
  selected: number[]

  logs: string[]
  logOpen: boolean
  running: { step: Step; date: string } | null
  build: { quick: boolean }

  toasts: Toast[]
  confirmReq: ConfirmReq | null
  newIssueOpen: string | false

  /** Редактор документа на экране — для «Вставити цитату» / «Медіа в текст» из правой панели */
  activeEditor: ActiveEditor | null
  /** Увеличивается, когда документ изменили снаружи (перегенерация, замена цитаты) — BlockNote пересоздаётся */
  docRev: number
  /** Поставить курсор в редактор нового пункта (после «Додати») */
  autofocus: boolean
}

export interface ActiveEditor {
  allowMedia: boolean
  insertQuote(text: string): void
  insertMedia(ids: string[]): void
  replaceText(from: string, to: string): boolean
}

interface Actions {
  boot(): Promise<void>
  refreshDates(): Promise<void>
  refreshTemplates(): Promise<void>
  setIssueMode(m: 'list' | 'cal'): void
  shiftMonth(delta: number | 'today'): void
  openIssue(date: string): Promise<void>
  showLauncher(): Promise<void>
  load(date: string, keepView?: boolean): Promise<void>

  /** Изменить выпуск: копия → правка → автосохранение с дебаунсом */
  mutate(fn: (p: Paper) => void): void
  save(): Promise<boolean>
  /** Сбросить дебаунс и сохранить сейчас (смена экрана, выход в лаунчер, закрытие окна) */
  flush(): Promise<boolean>

  openView(vid: string): Promise<void>
  toggleExpanded(id: string, open?: boolean): void
  setRtab(t: RightTab): void
  setPanel(side: 'left' | 'right', open?: boolean): void
  setPicking(i: number | null): void

  setChat(p: Partial<ChatFilter>): void
  toggleSelect(id: number): void
  clearSelection(): void

  refreshCheck(): Promise<void>
  refreshBackups(): Promise<void>
  restore(name: string, time: string): Promise<void>

  runStep(step: Step, date?: string): Promise<void>
  log(line: string): void
  done(step: string, rc: number): Promise<void>
  setLogOpen(open?: boolean): void
  setQuick(q: boolean): void
  openPaper(): Promise<void>
  newIssue(date: string, generate: boolean): Promise<void>
  setNewIssueOpen(v: string | false): void

  toast(msg: string, action?: string, run?: () => void): void
  dismissToast(id: number): void
  confirm(title: string, text: string, ok?: string, danger?: boolean): Promise<boolean>
  bumpDoc(): void
}

export type EditorStore = State & Actions

const SAVE_DELAY = 1500
let saveTimer: ReturnType<typeof setTimeout> | undefined
let checkTimer: ReturnType<typeof setTimeout> | undefined
let saving: Promise<boolean> | null = null
let chain: (() => Promise<void> | void) | null = null
let toastId = 0

const loadBuild = () => {
  try {
    return { quick: JSON.parse(localStorage.getItem('visnyk.build') || '{}').quick ?? true }
  } catch {
    return { quick: true }
  }
}

const now = new Date()

export const GEN_WARN = 'Генерація перезапише весь випуск. Поточну версію буде збережено у «Версіях».'

export const useEditor = create<EditorStore>()((set, get) => ({
  booted: false,
  mock: false,
  bootError: null,
  screen: 'launcher',
  issueMode: 'list',
  cal: { year: now.getFullYear(), month: now.getMonth(), init: false },
  dates: [],
  templates: [],
  schema: null,
  date: null,
  paper: null,
  blocks: [],
  messages: [],
  msgMap: new Map(),
  check: [],
  backups: null,
  view: 'news',
  expanded: { news: true, quotes: false, short: false, jokes: false, custom: false },
  rtab: 'chat',
  panels: { left: true, right: true },
  pickingQuoteIdx: null,
  saveStatus: '',
  dirty: false,
  chat: { q: '', media: false, noreply: false, limit: 300 },
  selected: [],
  logs: [],
  logOpen: false,
  running: null,
  build: loadBuild(),
  toasts: [],
  confirmReq: null,
  newIssueOpen: false,
  activeEditor: null,
  docRev: 0,
  autofocus: false,

  async boot() {
    try {
      const api = await connectApi()
      const schema = await api.schema()
      set({ schema, mock: isMock() })
      await Promise.all([get().refreshTemplates(), get().refreshDates()])
      set({ booted: true })
      const start = await api.initial()
      if (start) await get().openIssue(start)
    } catch (e) {
      set({ bootError: String(e), booted: true })
    }
  },

  async refreshDates() {
    const dates = await getApi().dates()
    const { cal } = get()
    if (dates.length && !cal.init) {
      const latest = [...dates].sort((a, b) => b.date.localeCompare(a.date))[0].date
      const dt = new Date(latest + 'T12:00')
      set({ cal: { year: dt.getFullYear(), month: dt.getMonth(), init: true } })
    }
    set({ dates })
  },

  async refreshTemplates() {
    try {
      set({ templates: (await getApi().templates()) || [] })
    } catch {
      set({ templates: [] })
    }
  },

  setIssueMode: issueMode => set({ issueMode }),

  shiftMonth(delta) {
    const { cal } = get()
    if (delta === 'today') return set({ cal: { ...cal, year: now.getFullYear(), month: now.getMonth() } })
    let { year, month } = cal
    month += delta
    if (month < 0) { month = 11; year-- }
    if (month > 11) { month = 0; year++ }
    set({ cal: { ...cal, year, month } })
  },

  async openIssue(date) {
    if (!(await get().flush())) return
    set({ screen: 'workspace' })
    await get().load(date)
  },

  async showLauncher() {
    if (!(await get().flush())) return
    set({ screen: 'launcher', pickingQuoteIdx: null })
    get().refreshDates()
  },

  async load(date, keepView = false) {
    clearTimeout(saveTimer)
    const api = getApi()
    const [paper, messages] = await Promise.all([api.load(date), api.messages(date)])
    const { schema, view } = get()
    const blocks = paper && schema ? buildBlocks(schema, paper) : []
    document.title = `Вісник — ${fmtDate(date)}`
    set({
      date,
      paper,
      blocks,
      messages,
      msgMap: new Map(messages.map(m => [m.id, m])),
      check: [],
      backups: null,
      selected: [],
      chat: { ...get().chat, limit: 300 },
      pickingQuoteIdx: null,
      dirty: false,
      saveStatus: paper ? 'saved' : '',
      view: keepView ? view : blocks.some(b => b.id === 'news') ? 'news' : (blocks[0]?.id ?? 'news'),
    })
    if (paper) get().refreshCheck()
    if (get().rtab === 'versions') get().refreshBackups()
  },

  mutate(fn) {
    const { paper, schema } = get()
    if (!paper) return
    const next = structuredClone(paper)
    fn(next)
    set({ paper: next, blocks: schema ? buildBlocks(schema, next) : get().blocks, dirty: true, saveStatus: 'dirty' })
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void get().save(), SAVE_DELAY)
  },

  async save() {
    clearTimeout(saveTimer)
    const { paper, date } = get()
    if (!paper || !date) return true
    if (saving) await saving
    if (!get().dirty) return true
    set({ saveStatus: 'saving' })
    const snapshot = get().paper
    saving = (async () => {
      try {
        const r = await getApi().save(date, snapshot!)
        if (!r?.ok) throw new Error(r?.error || 'save failed')
        // правки, сделанные во время записи, остаются «грязными» и уйдут следующим сохранением
        const changedMeanwhile = get().paper !== snapshot
        set({ dirty: changedMeanwhile, saveStatus: changedMeanwhile ? 'dirty' : 'saved' })
        if (changedMeanwhile) saveTimer = setTimeout(() => void get().save(), SAVE_DELAY)
        clearTimeout(checkTimer)
        checkTimer = setTimeout(() => void get().refreshCheck(), 400)
        return true
      } catch {
        set({ saveStatus: 'err' })
        return false
      } finally {
        saving = null
      }
    })()
    return saving
  },

  async flush() {
    window.dispatchEvent(new Event('editor:flush')) // активный BlockNote отдаёт отложенные изменения
    if (saving) await saving
    if (!get().dirty) return true
    return get().save()
  },

  async openView(vid) {
    await get().flush()
    const [bid] = vid.split('::')
    const expanded = { ...get().expanded }
    if (vid.includes('::') && expanded[bid] === false) expanded[bid] = true
    set({ view: vid, pickingQuoteIdx: null, expanded })
    if (window.matchMedia('(max-width: 1050px)').matches) get().setPanel('left', false)
  },

  toggleExpanded(id, open) {
    const expanded = { ...get().expanded }
    expanded[id] = open ?? !expanded[id]
    set({ expanded })
  },

  setRtab(rtab) {
    set({ rtab })
    if (rtab === 'versions') get().refreshBackups()
  },

  setPanel(side, open) {
    const panels = { ...get().panels }
    panels[side] = open ?? !panels[side]
    // на узком окне панели накрывают редактор — открыта только одна
    if (panels[side] && window.matchMedia('(max-width: 1050px)').matches) panels[side === 'left' ? 'right' : 'left'] = false
    set({ panels })
  },

  setPicking(i) {
    set({ pickingQuoteIdx: i })
    if (i !== null) {
      get().setRtab('chat')
      get().setPanel('right', true)
    }
  },

  setChat: p => set({ chat: { ...get().chat, ...p } }),
  toggleSelect(id) {
    const s = get().selected
    set({ selected: s.includes(id) ? s.filter(x => x !== id) : [...s, id] })
  },
  clearSelection: () => set({ selected: [] }),

  async refreshCheck() {
    const { paper, date } = get()
    if (!paper?.content || !date) return set({ check: [] })
    try {
      set({ check: (await getApi().check(date, paper)) ?? [] })
    } catch {
      /* проверка не критична */
    }
  },

  async refreshBackups() {
    const { date } = get()
    if (!date) return
    set({ backups: null })
    set({ backups: await getApi().backups(date) })
  },

  async restore(name, time) {
    const { date } = get()
    if (!date) return
    const ok = await get().confirm('Відновити версію?', `Випуск повернеться до стану від ${time}. Поточний стан збережеться у версіях.`, 'Відновити')
    if (!ok || !(await get().flush())) return
    const r = await getApi().restore(date, name)
    if (r.error) return get().toast(r.error)
    await get().load(date, true)
    get().toast('Версію відновлено')
  },

  async runStep(step, d) {
    const date = d ?? get().date
    if (!date) return
    if (step === 'generate' && d === undefined && get().paper && !(await get().confirm('Перегенерувати випуск?', GEN_WARN, 'Перегенерувати', true))) return
    if (!(await get().flush())) return
    set({ logs: [`— ${step} ${date} —`], logOpen: true, running: { step, date } })
    const tpl = (date === get().date ? get().paper?.template : '') || ''
    const r = await getApi().run(step, date, get().build.quick, tpl)
    if (r?.error) {
      get().log(r.error)
      set({ running: null })
    }
  },

  log(line) {
    set({ logs: [...get().logs, line], logOpen: true })
  },

  async done(step, rc) {
    const run = get().running
    get().log(rc === 0 ? `— ${step}: готово —` : `— ${step}: помилка (${rc}) —`)
    get().toast(rc === 0 ? `✓ ${step}: готово` : `⚠ ${step}: помилка`)
    set({ running: null })
    const next = chain
    chain = null
    if (rc !== 0 || !run) return
    if (next) return void (await next())
    await get().refreshDates()
    if (step === 'generate') await get().openIssue(run.date)
  },

  setLogOpen: open => set({ logOpen: open ?? !get().logOpen }),

  setQuick(quick) {
    set({ build: { quick } })
    try { localStorage.setItem('visnyk.build', JSON.stringify({ quick })) } catch { /* без localStorage — только на сессию */ }
  },

  async openPaper() {
    const { date } = get()
    if (!date) return
    const r = await getApi().open_paper(date)
    if (r?.error) get().toast(r.error)
  },

  async newIssue(dt, generate) {
    const api = getApi()
    const have = (await api.dates()).find(x => x.date === dt)
    if (have?.paper && generate && !(await get().confirm('Перегенерувати випуск?', GEN_WARN, 'Перегенерувати', true))) return
    if (!(await get().flush())) return
    set({ newIssueOpen: false })
    const proceed = async () => {
      if (generate) return get().runStep('generate', dt)
      const r = await api.new_issue(dt)
      if (r.error) return get().toast(r.error)
      await get().refreshDates()
      await get().openIssue(dt)
    }
    if (have?.paper && !generate) return get().openIssue(dt)
    if (have?.chat) return proceed()
    chain = proceed
    await get().runStep('export', dt)
  },
  setNewIssueOpen: v => set({ newIssueOpen: v }),

  toast(msg, action, run) {
    const id = ++toastId
    set({ toasts: [...get().toasts, { id, msg, action, run }] })
    setTimeout(() => get().dismissToast(id), action ? 6500 : 2600)
  },
  dismissToast: id => set({ toasts: get().toasts.filter(t => t.id !== id) }),

  bumpDoc: () => set({ docRev: get().docRev + 1 }),

  confirm(title, text, ok = 'Так', danger = false) {
    return new Promise<boolean>(resolve => set({ confirmReq: { title, text, ok, danger, resolve } }))
  },
}))

// ── Производные значения ──
export const useActiveBlock = () =>
  useEditor(s => {
    const [bid] = s.view.split('::')
    return s.blocks.find(b => b.id === bid) ?? s.blocks[0]
  })

export const hasWarn = (check: CheckItem[], blockId: string, itemIdx: number | null = null) =>
  check.some(x => x.level !== 'info' && x.block === blockId && (itemIdx == null || x.item === itemIdx))

export { isListBlock, itemsOf }

/** window.EDITOR регистрируется один раз; вызовы идут прямо в стор, поэтому журнал не теряется при перерисовках */
export function registerBridge() {
  if (window.EDITOR) return
  const s = () => useEditor.getState()
  window.EDITOR = {
    log: line => s().log(line),
    done: (step, rc) => void s().done(step, rc),
    // для editor.py при закрытии окна: несохранённый выпуск, чтобы Python дописал его сам
    pending: () => {
      window.dispatchEvent(new Event('editor:flush')) // синхронно забирает правки из активного BlockNote
      const { dirty, date, paper } = s()
      if (!dirty || !date || !paper) return null
      clearTimeout(saveTimer) // дальше пишет Python — чтобы не было двух записей подряд
      return { date, paper }
    },
    flush: () => s().flush(),
  }
  // в pywebview несохранённое дописывает сам editor.py при закрытии окна (EDITOR.pending);
  // вызов Python из beforeunload там не нужен — только для мока в браузере
  window.addEventListener('beforeunload', () => {
    if (s().mock && s().dirty) void s().save()
  })
}
