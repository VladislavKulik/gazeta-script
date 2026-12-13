// Паттерн 2 для всех разделов, кроме документов: «Коротко», «Анекдоти», «Цитати дня», «Діалог дня» —
// один плоский список; «Герой дня», «Випуск», «Слово дня» — одинаковые плоские формы.
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { getApi, type ChatMessage, type Paper } from '@/api'
import { DEFAULT_ORDER, SECTION_DEFS, getIn, itemsOf, layoutOf, setIn, type Json, type TreeBlock } from '@/lib/paper'
import { fmtDate, quoteOf } from '@/lib/text'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'
import { openBlockRegen, pickMessages } from '@/store/modals'
import { Empty, SectionHead, moveIn, mutateList, removeItem } from './common'
import { AutoText, Field, FlatList, FormSection, Meta, RowAction, mdKeys } from './flat'

type Rec = Record<string, unknown>

const REGEN: Record<string, string> = { short: 'Перегенерувати…', jokes: 'Перегенерувати…' }

/** Фокус строки: пришли из дерева (b::i) или только что добавили пункт */
function useFocusRow(initial: number) {
  const [focus, setFocus] = useState(initial)
  useEffect(() => setFocus(initial), [initial])
  return [focus, setFocus] as const
}

const quoteFields = (m: ChatMessage) => ({ message_id: m.id, sender: m.sender, time: m.time, text: quoteOf(m) })

// ── «Коротко» / «Анекдоти» ──
export function StringsScreen({ b, focus: initial = -1 }: { b: TreeBlock; focus?: number }) {
  const paper = useEditor(s => s.paper)
  const arr = itemsOf(paper, b) as string[]
  const [focus, setFocus] = useFocusRow(initial)
  const add = () => {
    mutateList(b, a => a.push(''))
    setFocus(arr.length)
  }
  return (
    <>
      <SectionHead title={b.title}>
        {REGEN[b.id] && (
          <Button variant="ghost" onClick={() => openBlockRegen(b)}>
            {REGEN[b.id]}
          </Button>
        )}
        <Button variant="outline" onClick={add}>
          <Plus /> Додати
        </Button>
      </SectionHead>
      {!arr.length ? (
        <Empty>Тут поки порожньо.</Empty>
      ) : (
        <FlatList
          label={b.title}
          items={arr}
          onMove={(from, to) => mutateList(b, a => moveIn(a, from, to))}
          render={(text, i) => (
            <AutoText
              value={String(text ?? '')}
              autoFocus={i === focus}
              placeholder={b.id === 'jokes' ? 'Текст анекдоту…' : 'Коротка новина…'}
              aria-label={`${b.title}, пункт ${i + 1}`}
              onValue={v => mutateList(b, a => (a[i] = v))}
            />
          )}
          actions={(_, i) => (
            <RowAction label="Видалити" onClick={() => removeItem(b, i)}>
              <Trash2 />
            </RowAction>
          )}
        />
      )}
      <AddRow onClick={add} />
      <Hint>Ctrl+B / Ctrl+I — жирний / курсив · Alt+↑/↓ або ⋮⋮ — порядок</Hint>
    </>
  )
}

const AddRow = ({ onClick, label = 'Додати' }: { onClick: () => void; label?: string }) => (
  <Button variant="ghost" className="mt-2 text-fg-3 hover:text-fg" onClick={onClick}>
    <Plus /> {label}
  </Button>
)
const Hint = ({ children }: { children: React.ReactNode }) => <p className="mt-4 text-xs text-fg-3">{children}</p>

// ── «Цитати дня» ──
export function QuotesScreen({ b, focus = -1 }: { b: TreeBlock; focus?: number }) {
  const paper = useEditor(s => s.paper)
  const arr = itemsOf(paper, b) as Rec[]
  const used = () => new Set(itemsOf(useEditor.getState().paper, b).map(x => (x as Rec).message_id as number))
  const addFromChat = async () => {
    const ms = await pickMessages({ multi: true, used: used(), title: 'Оберіть цитати' })
    if (ms?.length) mutateList(b, a => ms.forEach(m => a.push(quoteFields(m))))
  }
  const replace = async (i: number) => {
    const [m] = (await pickMessages({ used: used(), title: 'Оберіть нову цитату' })) ?? []
    if (m) mutateList(b, a => Object.assign(a[i] as Rec, quoteFields(m)))
  }
  return (
    <>
      <SectionHead title={b.title}>
        <Button variant="outline" onClick={addFromChat}>
          <Plus /> З чату
        </Button>
      </SectionHead>
      {!arr.length ? (
        <Empty>Цитат ще немає. Натисніть «З чату».</Empty>
      ) : (
        <FlatList
          label={b.title}
          items={arr}
          rowKey={(q, i) => `${q.message_id ?? 'q'}-${i}`}
          onMove={(from, to) => mutateList(b, a => moveIn(a, from, to))}
          render={(q, i) => (
            <>
              <AutoText value={String(q.text ?? '')} autoFocus={i === focus} aria-label={`Цитата ${i + 1}`} onValue={v => mutateList(b, a => ((a[i] as Rec).text = v))} />
              <Meta parts={[q.sender as string, q.time as string]} />
            </>
          )}
          actions={(_, i) => (
            <>
              <RowAction label="Замінити з чату" onClick={() => void replace(i)}>
                <RefreshCw />
              </RowAction>
              <RowAction label="Видалити" onClick={() => removeItem(b, i, 'Цитату видалено')}>
                <Trash2 />
              </RowAction>
            </>
          )}
        />
      )}
    </>
  )
}

// ── «Діалог дня» ──
/** Изменить узел раздела (создав объект, если его нет) */
const mutateNode = (path: string, fn: (n: Rec) => void) =>
  useEditor.getState().mutate(p => {
    let n = getIn(p, path) as Rec | undefined
    if (!n || typeof n !== 'object') {
      n = {}
      setIn(p as Json, path, n)
    }
    fn(n)
  })

export function DialogueScreen({ b }: { b: TreeBlock }) {
  const d = (useEditor(s => getIn(s.paper, b.path)) ?? {}) as Rec
  const msgs = (Array.isArray(d.messages) ? d.messages : []) as Rec[]
  const toast = useEditor(s => s.toast)
  const syncRange = (n: Rec) => {
    const ms = n.messages as Rec[]
    if (ms.length) n.time_range = `${ms[0].time} – ${ms[ms.length - 1].time}`
  }
  const edit = (fn: (ms: Rec[], n: Rec) => void) =>
    mutateNode(b.path, n => {
      n.messages = Array.isArray(n.messages) ? n.messages : []
      fn(n.messages as Rec[], n)
    })
  const line = (m: ChatMessage) => ({ sender: m.sender, time: m.time, text: quoteOf(m) })
  const addFromChat = async () => {
    const ms = await pickMessages({ multi: true, title: 'Оберіть репліки діалогу' })
    if (!ms?.length) return
    edit((arr, n) => {
      ms.forEach(m => arr.push(line(m)))
      arr.sort((x, y) => String(x.time).localeCompare(String(y.time)))
      syncRange(n)
    })
  }
  const replace = async (i: number) => {
    const [m] = (await pickMessages({ title: 'Оберіть нову репліку' })) ?? []
    if (m) edit(arr => Object.assign(arr[i], line(m)))
  }
  const remove = (i: number) => {
    const snap = structuredClone(msgs)
    edit((arr, n) => {
      arr.splice(i, 1)
      syncRange(n)
    })
    toast('Репліку видалено', 'Скасувати', () =>
      edit((arr, n) => {
        arr.splice(0, arr.length, ...snap)
        syncRange(n)
      }),
    )
  }

  return (
    <>
      <SectionHead title={b.title}>
        <Button variant="outline" onClick={addFromChat}>
          <Plus /> З чату
        </Button>
      </SectionHead>
      <div className="grid grid-cols-2 gap-6">
        <Field label="Тема" htmlFor="dlg-topic">
          <Input id="dlg-topic" value={String(d.topic ?? '')} onChange={e => mutateNode(b.path, n => (n.topic = e.target.value))} />
        </Field>
        <Field label="Проміжок часу" htmlFor="dlg-range">
          <Input id="dlg-range" value={String(d.time_range ?? '')} onChange={e => mutateNode(b.path, n => (n.time_range = e.target.value))} />
        </Field>
      </div>
      {!msgs.length ? (
        <Empty>Реплік ще немає. Натисніть «З чату».</Empty>
      ) : (
        <FlatList
          label="Репліки"
          items={msgs}
          onMove={(from, to) => edit(arr => moveIn(arr, from, to))}
          render={(m, i) => (
            <>
              <AutoText value={String(m.text ?? '')} aria-label={`Репліка ${i + 1}`} onValue={v => edit(arr => (arr[i].text = v))} />
              <Meta parts={[m.sender as string, m.time as string]} />
            </>
          )}
          actions={(_, i) => (
            <>
              <RowAction label="Замінити з чату" onClick={() => void replace(i)}>
                <RefreshCw />
              </RowAction>
              <RowAction label="Видалити" onClick={() => remove(i)}>
                <Trash2 />
              </RowAction>
            </>
          )}
        />
      )}
    </>
  )
}

// ── «Герой дня» ──
export function HeroScreen({ b }: { b: TreeBlock }) {
  const h = (useEditor(s => getIn(s.paper, b.path)) ?? {}) as Rec
  const messages = useEditor(s => s.messages)
  const senders = [...new Set(messages.map(m => m.sender))].sort()
  const set = (k: string, v: string) => mutateNode(b.path, n => (n[k] = v))
  const who = String(h.sender ?? '')
  const n = messages.filter(m => m.sender === who).length

  return (
    <>
      <SectionHead title={b.title}>
        <Button
          variant="ghost"
          onClick={async () => {
            const [m] = (await pickMessages({ title: 'Оберіть повідомлення героя' })) ?? []
            if (m) set('sender', m.sender)
          }}
        >
          Обрати з чату
        </Button>
        <Button variant="ghost" onClick={() => openBlockRegen(b)}>
          Перегенерувати…
        </Button>
      </SectionHead>
      <Field label="Хто" htmlFor="hero-who" hint={who ? (n ? `У чаті за день: ${n} повідомл.` : 'У чаті за день не писав(ла)') : undefined}>
        <Input id="hero-who" list="hero-senders" value={who} placeholder="Ім’я з чату" onChange={e => set('sender', e.target.value)} />
        <datalist id="hero-senders">
          {senders.map(s => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </Field>
      <Field label="Звання" htmlFor="hero-title">
        <Input id="hero-title" value={String(h.title ?? '')} placeholder="Напр. «Головний оптиміст чату»" onChange={e => set('title', e.target.value)} />
      </Field>
      <Field label="За що" htmlFor="hero-reason" hint="Ctrl+B / Ctrl+I — жирний / курсив">
        <Textarea
          id="hero-reason"
          rows={3}
          value={String(h.reason ?? '')}
          placeholder="Одним-двома реченнями…"
          onChange={e => set('reason', e.target.value.replace(/\n/g, ' '))}
          onKeyDown={mdKeys(v => set('reason', v))}
        />
      </Field>
    </>
  )
}

// ── «Слово дня» ──
export function WordScreen() {
  const w = (useEditor(s => s.paper?.word) ?? {}) as Rec
  const dict = (Array.isArray(w.dictionary) ? w.dictionary : []) as string[]
  const { mutate } = useEditor.getState()
  // словарь редактируется строкой «слово, слово»; в JSON — массив
  const [dictText, setDictText] = useState(() => dict.join(', '))
  const editWord = (fn: (w: Rec) => void) =>
    mutate(p => {
      const x = (p.word ??= { word: '', len: 0, hint: '', why: '', dictionary: [] }) as Rec
      fn(x)
    })
  const chars = [...String(w.word ?? '').trim()]

  return (
    <>
      <SectionHead title="Слово дня" />
      <Field label="Загадане слово" htmlFor="w-word" hint={chars.length ? `${chars.length} літер` : undefined}>
        <div className="mb-3 flex min-h-10 flex-wrap gap-1" aria-hidden>
          {chars.map((c, i) => (
            <div key={i} className="grid size-10 place-items-center rounded-md border border-line text-base font-semibold uppercase">
              {c}
            </div>
          ))}
        </div>
        <Input
          id="w-word"
          value={String(w.word ?? '')}
          placeholder="Слово…"
          onChange={e =>
            editWord(x => {
              x.word = e.target.value.trim().toLowerCase()
              x.len = [...String(x.word)].length
            })
          }
        />
      </Field>
      <Field label="Підказка" htmlFor="w-hint">
        <Input id="w-hint" value={String(w.hint ?? '')} placeholder="Необов’язково" onChange={e => editWord(x => (x.hint = e.target.value))} />
      </Field>
      <Field label="Пояснення вибору" htmlFor="w-why">
        <Textarea id="w-why" rows={3} value={String(w.why ?? '')} onChange={e => editWord(x => (x.why = e.target.value))} />
      </Field>
      <Field label="Словник випуску" htmlFor="w-dict" hint="Слова через кому — їх приймає гра як можливі відповіді">
        <Textarea
          id="w-dict"
          rows={2}
          value={dictText}
          onChange={e => {
            setDictText(e.target.value)
            const words = [...new Set(e.target.value.split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean))]
            editWord(x => (x.dictionary = words))
          }}
        />
      </Field>
    </>
  )
}

// ── «Випуск» ──
function saveLayout(p: Paper, order: string[], hidden: Set<string>) {
  if (order.join() === DEFAULT_ORDER.join() && !hidden.size) delete p.layout
  else p.layout = { order, hidden: [...hidden] }
}

export function IssueScreen({ b }: { b: TreeBlock }) {
  const paper = useEditor(s => s.paper)!
  const date = useEditor(s => s.date)!
  const templates = useEditor(s => s.templates)
  const quick = useEditor(s => s.build.quick)
  const running = useEditor(s => s.running)
  const { mutate, setQuick, runStep, openPaper, refreshTemplates, toast } = useEditor.getState()
  const [autoNum, setAutoNum] = useState<number | null | undefined>(undefined)

  useEffect(() => {
    getApi().issue_info(date).then(r => setAutoNum(r?.auto ?? null), () => setAutoNum(null))
    void refreshTemplates()
  }, [date, refreshTemplates])

  const numText = paper.issue
    ? `Вручну: №${paper.issue}` + (autoNum ? ` (автоматично було б №${autoNum})` : '')
    : autoNum
      ? `Автоматично: №${autoNum} — від дати першого випуску`
      : autoNum === null
        ? 'Автоматичного номера немає: у .env не задано NEWSPAPER_START'
        : undefined
  const cur = paper.template || ''
  const known = templates.some(t => t.id === cur)
  const lay = layoutOf(paper)
  const moveSec = (from: number, to: number) =>
    mutate(p => {
      const l = layoutOf(p)
      l.order.splice(to, 0, l.order.splice(from, 1)[0])
      saveLayout(p, l.order, l.hidden)
    })
  const toggle = (k: string, on: boolean) =>
    mutate(p => {
      const l = layoutOf(p)
      if (on) l.hidden.delete(k)
      else l.hidden.add(k)
      saveLayout(p, l.order, l.hidden)
    })

  return (
    <>
      <SectionHead title={b.title} sub={fmtDate(date)} />
      <div className="grid grid-cols-[1fr_180px] gap-6">
        <Field label="Назва газети" htmlFor="f-name">
          <Input id="f-name" value={paper.newspaper_name ?? ''} onChange={e => mutate(p => void (p.newspaper_name = e.target.value))} />
        </Field>
        <Field label="Номер випуску" htmlFor="f-num">
          <Input
            id="f-num"
            inputMode="numeric"
            placeholder={autoNum ? `авто: ${autoNum}` : 'авто'}
            value={paper.issue ?? ''}
            onChange={e => {
              const v = e.target.value.replace(/\D/g, '')
              mutate(p => {
                if (v) p.issue = +v
                else delete p.issue
              })
            }}
          />
        </Field>
      </div>
      {numText && <p className="-mt-4 mb-6 text-xs text-fg-3">{numText}</p>}
      <Field
        label="Підзаголовок випуску"
        htmlFor="f-tag"
        hint={
          <button className="underline-offset-2 hover:text-fg hover:underline" onClick={() => openBlockRegen(b)}>
            Згенерувати новий моделлю…
          </button>
        }
      >
        <Input
          id="f-tag"
          value={paper.content?.tagline ?? ''}
          onChange={e =>
            mutate(p => {
              p.content ??= {}
              p.content.tagline = e.target.value
            })
          }
        />
      </Field>

      <FormSection title="Збирання">
        <Field
          label="Шаблон цього випуску"
          hint={
            !known && cur ? (
              <span className="text-danger">Шаблону «{cur}» немає в папці templates/ — збирання впаде. Оберіть інший.</span>
            ) : (
              templates.find(t => t.id === cur)?.desc
            )
          }
        >
          <Select
            value={cur || '__default'}
            onValueChange={v =>
              mutate(p => {
                if (v && v !== '__default') p.template = v
                else delete p.template
              })
            }
          >
            <SelectTrigger className="h-ctl w-full" aria-label="Шаблон цього випуску">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {templates.map(t => (
                <SelectItem key={t.id || '__default'} value={t.id || '__default'}>
                  {t.name}
                </SelectItem>
              ))}
              {!known && cur && <SelectItem value={cur}>{cur} (не знайдено)</SelectItem>}
            </SelectContent>
          </Select>
        </Field>
        <label className="mb-6 flex items-center justify-between gap-4">
          <span>
            <span className="block text-sm">Швидко, без PDF</span>
            <span className="block text-xs text-fg-3">Для всіх випусків. Лише HTML — збирається за кілька секунд</span>
          </span>
          <Switch checked={quick} onCheckedChange={setQuick} aria-label="Швидко, без PDF" />
        </label>
        <div className="mb-6 flex gap-2">
          <Button disabled={!!running} onClick={() => void runStep('render')}>
            {running?.step === 'render' ? 'Збираю…' : 'Зібрати'}
          </Button>
          <Button variant="outline" onClick={() => void openPaper()}>
            Відкрити в браузері
          </Button>
        </div>
      </FormSection>

      <FormSection
        title="Розділи газети"
        action={
          paper.layout ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const snap = structuredClone(paper.layout)
                mutate(p => void delete p.layout)
                toast('Розділи скинуто', 'Скасувати', () => mutate(p => void (p.layout = snap)))
              }}
            >
              Як за замовчуванням
            </Button>
          ) : undefined
        }
      >
        <p className="-mt-2 mb-4 text-xs text-fg-3">
          Порядок на головній сторінці — ⋮⋮ або Alt+↑/↓. Приховане лишається у файлі випуску.
          {cur && ' Порядок і приховування «Цифр дня» та «Ігор» працюють лише у стандартному шаблоні.'}
        </p>
        <FlatList
          label="Розділи газети"
          items={lay.order}
          rowKey={k => k}
          onMove={moveSec}
          render={key => {
            const def = SECTION_DEFS.find(x => x.key === key)!
            const off = lay.hidden.has(key)
            return (
              <div className="flex items-start gap-4">
                <div className={cn('min-w-0 flex-1', off && 'text-fg-3')}>
                  <div className="text-sm">
                    {def.title}
                    {def.note && <span className="ml-2 text-xs text-fg-3">{def.note}</span>}
                  </div>
                  {def.rubrics && (
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                      {def.rubrics.map(([k, label]) => {
                        const on = !lay.hidden.has(k)
                        return (
                          <button
                            key={k}
                            disabled={off}
                            aria-pressed={on}
                            title={on ? 'Сховати рубрику' : 'Показати рубрику'}
                            onClick={() => toggle(k, !on)}
                            className={cn('text-xs disabled:opacity-50', on ? 'text-fg-2 hover:text-fg' : 'text-fg-3 line-through hover:text-fg-2')}
                          >
                            {label}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
                {def.fixed ? (
                  <span className="text-xs text-fg-3" title="Новини є в кожному випуску">
                    завжди
                  </span>
                ) : (
                  <Switch checked={!off} onCheckedChange={v => toggle(key, v)} aria-label={`Показувати «${def.title}»`} />
                )}
              </div>
            )
          }}
        />
      </FormSection>
    </>
  )
}

// ── неизвестные ключи: raw JSON ──
export function RawScreen({ b }: { b: TreeBlock }) {
  const value = useEditor(s => getIn(s.paper, b.path))
  const [text, setText] = useState(() => JSON.stringify(value, null, 2) ?? '')
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      <SectionHead title={b.title} />
      <Field label="JSON" htmlFor="raw-json" hint={err ? <span role="alert" className="text-danger">{err}</span> : 'Зміни зберігаються, щойно JSON коректний'}>
        <Textarea
          id="raw-json"
          spellCheck={false}
          aria-invalid={!!err}
          value={text}
          onChange={e => {
            setText(e.target.value)
            try {
              const v = JSON.parse(e.target.value)
              setErr(null)
              useEditor.getState().mutate(p => setIn(p as Json, b.path, v))
            } catch (ex) {
              setErr(`Помилка JSON: ${(ex as Error).message}. Поки помилку не виправлено, зміни не зберігаються.`)
            }
          }}
          className={cn('min-h-[480px] font-mono text-xs leading-5', err && 'border-danger')}
        />
      </Field>
    </>
  )
}
