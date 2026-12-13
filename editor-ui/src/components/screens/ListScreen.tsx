import { Plus } from 'lucide-react'
import { MediaView } from '@/components/common/MediaView'
import { WarnDot } from '@/components/workspace/Tree'
import { Button } from '@/components/ui/button'
import type { Article } from '@/api'
import { itemsOf, type TreeBlock } from '@/lib/paper'
import { plain } from '@/lib/text'
import { hasWarn, useEditor } from '@/store/editor'
import { Empty, SectionHead, moveIn, mutateList } from './common'
import { FlatList } from './flat'
import { openArticleFromPicker } from './NewsItem'

export const CUSTOM_TYPES: Record<string, string> = { announce: 'Анонс', note: 'Нотатка' }

/** Список документов («Новини», «Додаткові блоки») — тот же плоский список, строка открывает документ */
export function ListScreen({ b }: { b: TreeBlock }) {
  const paper = useEditor(s => s.paper)
  const check = useEditor(s => s.check)
  const openView = useEditor(s => s.openView)
  const arr = itemsOf(paper, b) as Record<string, unknown>[]
  const isNews = b.id === 'news'

  const fresh = () => JSON.parse(JSON.stringify(b.new ?? {}).replaceAll('{n}', String(Date.now() % 100000)))
  const add = () => {
    mutateList(b, a => a.push(fresh()))
    useEditor.setState({ autofocus: true })
    void openView(`${b.id}::${arr.length}`)
  }

  return (
    <>
      <SectionHead title={b.title}>
        {isNews && (
          <Button variant="ghost" onClick={openArticleFromPicker}>
            Із фрагмента чату…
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
          render={(it, i) => {
            const a = it as Article
            const title = plain(isNews ? a.title : it[b.item_title || 'title']) || '(без назви)'
            const sub = plain(isNews ? a.body : it[b.item_sub || 'text'])
            const meta = isNews
              ? [i === 0 ? 'Головна' : a.rubric || 'Без рубрики', (a.media_ids ?? []).length ? `медіа: ${(a.media_ids ?? []).length}` : '']
              : [CUSTOM_TYPES[String(it.type)] ?? String(it.type ?? ''), String(it.meta ?? '')]
            const cover = isNews ? (a.media_ids ?? [])[0] : undefined
            return (
              <button
                type="button"
                onClick={() => void openView(`${b.id}::${i}`)}
                className="flex w-full cursor-default items-start gap-4 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-base font-semibold hover:underline">{title}</span>
                    {hasWarn(check, b.id, i) && <WarnDot />}
                  </div>
                  {sub && <p className="mt-1 line-clamp-2 text-sm text-fg-2">{sub}</p>}
                  <div className="mt-1 text-xs text-fg-3">{meta.filter(Boolean).join(' · ')}</div>
                </div>
                {cover && (
                  <div className="h-14 w-20 shrink-0 overflow-hidden rounded-md bg-surface">
                    <MediaView id={cover} className="h-14 w-20 object-cover" />
                  </div>
                )}
              </button>
            )
          }}
        />
      )}
      {isNews && b.hint && <p className="mt-4 text-xs text-fg-3">{b.hint}</p>}
    </>
  )
}
