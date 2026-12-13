import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DocEditor } from '@/editor/DocEditor'
import { docOf, fieldsOf, type BNBlock } from '@/editor/convert'
import type { Article } from '@/api'
import { itemPath, itemsOf, type TreeBlock } from '@/lib/paper'
import { badQuotes } from '@/lib/quotes'
import { plain, quoteOf, shorten } from '@/lib/text'
import { useEditor } from '@/store/editor'
import { openArticleFrom, openRegen, pickMessages } from '@/store/modals'
import { Breadcrumbs, DeleteButton, mutateList, removeItem, useTakeAutofocus } from './common'

export async function openArticleFromPicker() {
  const ms = await pickMessages({ multi: true, title: 'Оберіть усі повідомлення, з яких писати статтю', goLabel: 'Далі' })
  if (ms?.length) openArticleFrom(ms.map(m => m.id))
}

/** Сохранить документ в статью, только если что-то поменялось (открытие экрана файл не трогает) */
export function applyDoc(it: Record<string, unknown>, doc: BNBlock[]) {
  const f = fieldsOf(doc)
  const same =
    f.title === (it.title ?? '') &&
    f.body === (it.body ?? '') &&
    JSON.stringify(f.media_ids) === JSON.stringify(it.media_ids ?? []) &&
    JSON.stringify(f.doc_blocks) === JSON.stringify(it.doc_blocks ?? null)
  if (same) return false
  Object.assign(it, { title: f.title, lead: f.lead, body: f.body, media_ids: f.media_ids, cover_media_id: f.media_ids[0] ?? null, doc_blocks: f.doc_blocks, body_blocks: f.body_blocks })
  return true
}

export function NewsItem({ b, idx }: { b: TreeBlock; idx: number }) {
  const paper = useEditor(s => s.paper)
  const docRev = useEditor(s => s.docRev)
  const messages = useEditor(s => s.messages)
  const autofocus = useTakeAutofocus()
  const arr = itemsOf(paper, b) as Article[]
  const it = arr[idx]
  // документ строится один раз на экран (и заново после внешних изменений — docRev)
  const [initial] = useState(() => (it ? docOf(it) : []))
  if (!it) return null

  const rubrics = [...new Set(['Головне', 'Новини', ...(b.fields?.find(f => f.key === 'rubric')?.options ?? []), ...arr.map(a => a.rubric).filter(Boolean)])] as string[]
  const words = plain(it.body).split(/\s+/).filter(Boolean).length
  const media = (it.media_ids ?? []).length
  const stats = [words && `${words} сл. · ~${Math.max(1, Math.round(words / 180))} хв`, media && `медіа: ${media}`].filter(Boolean).join(' · ')
  const bad = badQuotes(messages, it.body ?? '')

  const s = useEditor.getState()
  const replaceQuote = (q: string, real: string) => {
    const ok = s.activeEditor?.replaceText(`«${q}»`, `«${real}»`)
    if (!ok) {
      mutateList(b, a => {
        const x = a[idx] as Article
        x.body = String(x.body ?? '').replace(`«${q}»`, `«${real}»`)
        delete x.doc_blocks
        delete x.body_blocks
      })
      s.bumpDoc()
    }
    s.toast('Цитату замінено')
  }

  return (
    <>
      <Breadcrumbs b={b} current={shorten(plain(it.title) || '(без назви)', 70)} />
      <div className="mb-6 flex min-h-ctl items-center gap-3 text-sm">
        <label className="flex shrink-0 items-center gap-1 text-fg-3">
          Рубрика
          <input
            list="rubric-list"
            value={it.rubric ?? ''}
            placeholder="Без рубрики"
            aria-label="Рубрика"
            onChange={e => mutateList(b, a => ((a[idx] as Article).rubric = e.target.value))}
            size={Math.max(8, (it.rubric ?? '').length + 1)}
            className="h-ctl max-w-48 rounded-md bg-transparent px-2 text-fg outline-none hover:bg-hover focus:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60"
          />
          <datalist id="rubric-list">
            {rubrics.map(r => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        {idx === 0 && (
          <span className="shrink-0 text-xs text-fg-2" title="Перша новина — новина дня">
            Головна
          </span>
        )}
        <span className="min-w-0 truncate text-xs text-fg-3" title={stats}>
          {stats}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <DeleteButton
            onClick={() => (arr.length === 1 ? s.toast('У випуску має лишитися хоча б одна новина') : removeItem(b, idx))}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Ще дії зі статтею" title="Ще дії зі статтею">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {idx > 0 && (
                <DropdownMenuItem
                  onSelect={() => {
                    mutateList(b, a => a.unshift(a.splice(idx, 1)[0]))
                    void s.openView(`${b.id}::0`)
                    s.toast('Тепер це головна новина')
                  }}
                >
                  Зробити головною
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => void s.flush().then(ok => ok && openRegen(itemPath(b, idx), b.fields))}>Перегенерувати моделлю…</DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  mutateList(b, a => {
                    const c = structuredClone(a[idx]) as Article
                    c.id = c.slug = 'article-' + (Date.now() % 100000)
                    if (idx === 0) c.rubric = 'Новини'
                    a.splice(idx + 1, 0, c)
                  })
                  void s.openView(`${b.id}::${idx + 1}`)
                  s.toast('Копію створено')
                }}
              >
                Дублювати
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <DocEditor
        key={docRev}
        initial={docRev ? docOf(it) : initial}
        allowMedia
        autofocus={autofocus}
        onChange={doc => {
          const cur = itemsOf(useEditor.getState().paper, b)[idx] as Record<string, unknown> | undefined
          if (!cur) return
          const probe = structuredClone(cur)
          if (applyDoc(probe, doc)) mutateList(b, a => applyDoc(a[idx] as Record<string, unknown>, doc))
        }}
      />

      {bad.length > 0 && (
        <div className="mt-10 border-t border-line">
          {bad.map(({ q, best }) => (
            <div key={q} className="flex items-start gap-3 border-b border-line py-3 text-sm">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-warn" />
              <div className="min-w-0 flex-1">
                <div>Цитати «{shorten(q, 80)}» немає в чаті</div>
                {best && (
                  <div className="mt-1 text-xs text-fg-3">
                    Найближче — {best.sender}, {best.time}: «{shorten(quoteOf(best), 110)}»
                  </div>
                )}
              </div>
              {best && (
                <Button variant="outline" size="sm" onClick={() => replaceQuote(q, quoteOf(best))}>
                  Замінити
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
