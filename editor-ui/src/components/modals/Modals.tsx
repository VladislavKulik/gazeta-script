import { X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FilterButton } from '@/components/workspace/right/FilterButton'
import { MediaThumb, highlight } from '@/components/workspace/right/ChatTab'
import { getApi, type Article, type ChatMessage } from '@/api'
import { getIn, itemsOf, setIn, type Json } from '@/lib/paper'
import { plain, quoteOf } from '@/lib/text'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'
import { closeModal, useModals, type PickOptions } from '@/store/modals'

export function Modals() {
  const modal = useModals(s => s.modal)
  if (!modal) return null
  if (modal.kind === 'pick') return <PickMessages key="pick" opts={modal.opts} resolve={modal.resolve} />
  if (modal.kind === 'articleFrom') return <ArticleFrom ids={modal.ids} />
  if (modal.kind === 'regen') return <Regen path={modal.path} labels={Object.fromEntries((modal.fields ?? []).map(f => [f.key, f.label]))} />
  return <BlockRegen blockId={modal.block.id} title={modal.block.title} />
}

// ── Выбор сообщений: поиск + «Фільтр» (Медіа, автор, Скинути), «вже додано» ──
function PickMessages({ opts, resolve }: { opts: PickOptions; resolve: (m: ChatMessage[] | null) => void }) {
  const messages = useEditor(s => s.messages)
  const [q, setQ] = useState('')
  const [who, setWho] = useState('')
  const [media, setMedia] = useState(!!opts.media)
  const [limit, setLimit] = useState(250)
  const [chosen, setChosen] = useState<ChatMessage[]>([])
  const authors = useMemo(() => {
    const c = new Map<string, number>()
    messages.forEach(m => c.set(m.sender, (c.get(m.sender) ?? 0) + 1))
    return [...c].sort((a, b) => b[1] - a[1])
  }, [messages])
  const ql = q.trim().toLowerCase()
  const rows = messages.filter(
    m => (!media || (m.media_id && !m.fwd)) && (!who || m.sender === who) && (!ql || m.text.toLowerCase().includes(ql) || m.sender.toLowerCase().includes(ql)),
  )
  const active = (who ? 1 : 0) + (media ? 1 : 0)
  const finish = (v: ChatMessage[] | null) => {
    closeModal()
    resolve(v)
  }
  const click = (m: ChatMessage) => {
    if (!opts.multi) return finish([m])
    setChosen(c => (c.some(x => x.id === m.id) ? c.filter(x => x.id !== m.id) : [...c, m]))
  }

  return (
    <Dialog open onOpenChange={o => !o && finish(null)}>
      <DialogContent className="flex h-[80vh] max-w-[640px] flex-col gap-0 p-0">
        <DialogHeader className="border-b border-line p-4">
          <div className="flex items-baseline justify-between gap-4 pr-8">
            <DialogTitle>{opts.title || (opts.media ? 'Оберіть медіа' : 'Оберіть повідомлення')}</DialogTitle>
            <span className="text-xs text-fg-3">{rows.length} повідомлень</span>
          </div>
          <DialogDescription className="sr-only">Пошук і вибір повідомлень із чату за день</DialogDescription>
          <div className="mt-2 flex gap-2">
            <Input autoFocus placeholder="Пошук за словом або автором…" value={q} onChange={e => setQ(e.target.value)} aria-label="Пошук" />
            <FilterButton
              active={active}
              items={[
                { label: 'Медіа', checked: media, onToggle: () => setMedia(!media) },
                '-',
                { section: 'Автор' },
                { label: 'Усі', checked: !who, onToggle: () => setWho('') },
                ...authors.map(([n, c]) => ({ label: n, note: String(c), checked: who === n, onToggle: () => setWho(who === n ? '' : n) })),
                '-',
                { label: 'Скинути', reset: true as const, onReset: () => (setWho(''), setMedia(false)) },
              ]}
            />
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-2" role="list">
          {rows.slice(0, limit).map(m => {
            const sel = chosen.some(x => x.id === m.id)
            const used = opts.used?.has(m.id)
            return (
              <div
                key={m.id}
                role="listitem"
                tabIndex={0}
                aria-pressed={opts.multi ? sel : undefined}
                onClick={() => click(m)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    click(m)
                  }
                }}
                className={cn(
                  'mb-1 cursor-default rounded-md border border-transparent px-3 py-2 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60',
                  sel && 'border-line bg-hover',
                  used && 'text-fg-3',
                )}
              >
                <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                  <span>
                    <span className="font-medium text-fg-2">{m.sender}</span>
                    {used && <span className="text-fg-3"> · вже додано</span>}
                  </span>
                  <span className="text-fg-3 tabular-nums">{m.time}</span>
                </div>
                {m.media_id && <MediaThumb id={m.media_id} />}
                {quoteOf(m) && <div className="whitespace-pre-wrap">{highlight(quoteOf(m), ql)}</div>}
              </div>
            )
          })}
          {rows.length > limit && (
            <Button variant="ghost" className="w-full" onClick={() => setLimit(limit + 250)}>
              Показати ще ({rows.length - limit})
            </Button>
          )}
          {!rows.length && <div className="py-8 text-center text-fg-3">Нічого не знайдено.</div>}
        </div>
        <DialogFooter className="items-center border-t border-line p-4">
          {opts.multi ? (
            <div className="flex min-w-0 flex-1 flex-wrap gap-1">
              {chosen.map(m => (
                <span key={m.id} className="flex h-tag items-center gap-1 rounded-sm border border-line pr-1 pl-2 text-xs">
                  {m.time} {m.sender}
                  <button aria-label="Прибрати з вибору" className="text-fg-3 hover:text-fg" onClick={() => setChosen(c => c.filter(x => x.id !== m.id))}>
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <span className="flex-1 text-xs text-fg-3">Клікніть на повідомлення</span>
          )}
          <Button variant="ghost" onClick={() => finish(null)}>
            Закрити
          </Button>
          {opts.multi && (
            <Button disabled={!chosen.length} onClick={() => finish([...chosen].sort((a, b) => a.id - b.id))}>
              {opts.goLabel || 'Додати'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Общая форма «побажання → модель пише» ──
function HintStep({ title, go, busyLabel = 'Модель пише…', run }: { title: string; go: string; busyLabel?: string; run: (hint: string) => Promise<boolean> }) {
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(false)
  const submit = async () => {
    setBusy(true)
    const ok = await run(hint)
    setBusy(false)
    if (!ok) setRetry(true)
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="sr-only">Побажання для моделі</DialogDescription>
      </DialogHeader>
      <Input
        autoFocus
        value={hint}
        placeholder="Побажання (необов’язково): «коротше», «більше цитат»…"
        onChange={e => setHint(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && !busy && void submit()}
      />
      <DialogFooter>
        <Button variant="ghost" onClick={closeModal}>
          Скасувати
        </Button>
        <Button disabled={busy} onClick={() => void submit()}>
          {busy ? busyLabel : retry ? 'Спробувати ще' : go}
        </Button>
      </DialogFooter>
    </>
  )
}

function ArticleFrom({ ids }: { ids: number[] }) {
  return (
    <Dialog open onOpenChange={o => !o && closeModal()}>
      <DialogContent className="max-w-[480px]">
        <HintStep
          title={`Стаття з фрагмента чату (${ids.length} повідомл.)`}
          go="Написати статтю"
          run={async hint => {
            const s = useEditor.getState()
            if (!(await s.flush())) return false
            const r = await getApi().article_from(s.date!, ids, hint, s.paper!)
            if (r.error || !r.article) {
              s.toast(r.error || 'Модель нічого не повернула')
              return false
            }
            s.mutate(p => {
              p.content ??= {}
              p.content.articles = [...(p.content.articles ?? []), r.article!]
            })
            closeModal()
            s.clearSelection()
            const news = s.blocks.find(b => b.id === 'news')
            await s.openView(`news::${itemsOf(useEditor.getState().paper, news).length - 1}`)
            s.toast('Статтю додано')
            return true
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

const LABELS: Record<string, string> = { title: 'Заголовок', subtitle: 'Підзаголовок', lead: 'Лід', body: 'Текст', rubric: 'Рубрика', media_ids: 'Ілюстрації' }

function Regen({ path, labels }: { path: string; labels: Record<string, string> }) {
  const [res, setRes] = useState<{ old: Article; new: Article } | null>(null)
  const [keys, setKeys] = useState<Record<string, boolean>>({})
  return (
    <Dialog open onOpenChange={o => !o && closeModal()}>
      <DialogContent className={res ? 'max-w-[860px]' : 'max-w-[480px]'}>
        {!res ? (
          <HintStep
            title="Перегенерувати новину"
            go="Згенерувати"
            run={async hint => {
              const s = useEditor.getState()
              const r = await getApi().regen(s.date!, path, hint)
              if (r.error || !r.new || !r.old) {
                s.toast(r.error || 'Модель нічого не повернула')
                return false
              }
              const changed = Object.keys(r.new).filter(k => k !== 'cover_media_id' && JSON.stringify(r.new![k]) !== JSON.stringify(r.old![k]))
              setKeys(Object.fromEntries(changed.map(k => [k, true])))
              setRes({ old: r.old, new: r.new })
              return true
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Що прийняти?</DialogTitle>
              <DialogDescription>Позначте поля, які треба замінити новою версією.</DialogDescription>
            </DialogHeader>
            <div className="max-h-[60vh] overflow-y-auto">
              {!Object.keys(keys).length && <p className="text-fg-3">Без змін.</p>}
              {Object.keys(keys).map(k => (
                <label key={k} className="mb-3 grid grid-cols-[24px_1fr_1fr] gap-3 rounded-lg border border-line p-3 text-sm">
                  <Checkbox checked={keys[k]} onCheckedChange={v => setKeys({ ...keys, [k]: !!v })} aria-label={labels[k] || LABELS[k] || k} />
                  <div>
                    <div className="mb-1 text-xs text-fg-3">{(labels[k] || LABELS[k] || k) + ' — було'}</div>
                    <div className="whitespace-pre-wrap text-fg-2">{fmt(res.old[k])}</div>
                  </div>
                  <div>
                    <div className="mb-1 text-xs text-fg-3">стало</div>
                    <div className="whitespace-pre-wrap">{fmt(res.new[k])}</div>
                  </div>
                </label>
              ))}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={closeModal}>
                Відхилити
              </Button>
              <Button
                disabled={!Object.values(keys).some(Boolean)}
                onClick={() => {
                  const s = useEditor.getState()
                  s.mutate(p => {
                    const node = getIn(p, path) as Article
                    for (const [k, on] of Object.entries(keys)) {
                      if (!on) continue
                      node[k] = res.new[k]
                      // новый текст или медиа: документ строится заново из body / media_ids
                      if (k === 'body' || k === 'media_ids' || k === 'title') {
                        delete node.doc_blocks
                        delete node.body_blocks
                      }
                    }
                    if (node.media_ids) node.cover_media_id = node.media_ids[0] ?? null
                  })
                  s.bumpDoc()
                  closeModal()
                  s.toast('Застосовано')
                }}
              >
                Застосувати
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

const fmt = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v ? JSON.stringify(v, null, 2) : String(v ?? ''))

function BlockRegen({ blockId, title }: { blockId: string; title: string }) {
  const [res, setRes] = useState<{ old: unknown; new: unknown; path: string } | null>(null)
  const show = (v: unknown) =>
    Array.isArray(v) ? (
      <ol className="m-0 list-decimal pl-5">
        {v.map((x, i) => (
          <li key={i}>{plain(x)}</li>
        ))}
      </ol>
    ) : (
      <p className="m-0 whitespace-pre-wrap">{typeof v === 'object' && v ? Object.values(v).filter(Boolean).join(' · ') : plain(v)}</p>
    )
  const apply = (v: unknown) => {
    const s = useEditor.getState()
    s.mutate(p => setIn(p as Json, res!.path, v))
    closeModal()
    s.toast('Оновлено')
  }
  return (
    <Dialog open onOpenChange={o => !o && closeModal()}>
      <DialogContent className={res ? 'max-w-[820px]' : 'max-w-[480px]'}>
        {!res ? (
          <HintStep
            title={`${title}: перегенерувати`}
            go="Згенерувати"
            run={async hint => {
              const s = useEditor.getState()
              if (!(await s.flush())) return false
              const r = await getApi().regen_block(s.date!, blockId, hint, s.paper!)
              if (r.error || !r.path) {
                s.toast(r.error || 'Модель нічого не повернула')
                return false
              }
              setRes({ old: r.old, new: r.new, path: r.path })
              return true
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Що прийняти?</DialogTitle>
              <DialogDescription className="sr-only">Порівняння старої і нової версії</DialogDescription>
            </DialogHeader>
            <div className="grid max-h-[60vh] grid-cols-2 gap-4 overflow-y-auto text-sm">
              <div className="rounded-lg border border-line p-3 text-fg-2">
                <div className="mb-2 text-xs text-fg-3">Було</div>
                {show(res.old)}
              </div>
              <div className="rounded-lg border border-line p-3">
                <div className="mb-2 text-xs text-fg-3">Стало</div>
                {show(res.new)}
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={closeModal}>
                Відхилити
              </Button>
              {Array.isArray(res.new) && (
                <Button variant="outline" onClick={() => apply([...(Array.isArray(res.old) ? res.old : []), ...(res.new as unknown[])])}>
                  Додати
                </Button>
              )}
              <Button onClick={() => apply(res.new)}>Замінити</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
