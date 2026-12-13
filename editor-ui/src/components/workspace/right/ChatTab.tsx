import { memo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ChatMessage } from '@/api'
import { useLazyMedia } from '@/lib/media'
import { itemsOf } from '@/lib/paper'
import { plain, quoteOf } from '@/lib/text'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'
import { FilterButton } from './FilterButton'
import { openArticleFrom } from '@/store/modals'
import { MSG_MIME } from '@/editor/blocks'

export const highlight = (text: string, q: string): ReactNode =>
  !q
    ? text
    : text
        .split(new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i'))
        .map((p, i) => (i % 2 ? <mark key={i} className="rounded-sm bg-hover text-fg">{p}</mark> : p))

/** Вкладка «Чат»: поиск + «Фільтр» (Медіа, Без відповідей, Скинути), выбор сообщений, режим выбора цитаты */
export function ChatTab() {
  const messages = useEditor(s => s.messages)
  const chat = useEditor(s => s.chat)
  const selected = useEditor(s => s.selected)
  const picking = useEditor(s => s.pickingQuoteIdx)
  const { setChat } = useEditor.getState()

  const q = chat.q.trim().toLowerCase()
  const rows = messages.filter(
    m =>
      (!chat.media || (m.media_id && !m.fwd)) &&
      (!chat.noreply || !m.replies) &&
      (!q || m.text.toLowerCase().includes(q) || m.sender.toLowerCase().includes(q)),
  )
  const view = rows.slice(0, chat.limit)
  const active = (chat.media ? 1 : 0) + (chat.noreply ? 1 : 0)

  return (
    <>
      <div className="flex items-center gap-2 p-2">
        <Input placeholder="Пошук у чаті…" value={chat.q} onChange={e => setChat({ q: e.target.value })} aria-label="Пошук у чаті" />
        <FilterButton
          active={active}
          items={[
            { label: 'Медіа', checked: chat.media, onToggle: () => setChat({ media: !chat.media }) },
            { label: 'Без відповідей', checked: chat.noreply, onToggle: () => setChat({ noreply: !chat.noreply }) },
            '-',
            { label: 'Скинути', reset: true, onReset: () => setChat({ media: false, noreply: false }) },
          ]}
        />
      </div>
      {picking !== null && (
        <div className="mx-2 mb-2 rounded-md border border-line px-3 py-2 text-xs text-fg-2">Режим вибору: клікніть повідомлення, щоб замінити цитату.</div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="list">
        {view.map(m => (
          <ChatRow key={m.id} m={m} q={q} sel={selected.includes(m.id)} picking={picking !== null} />
        ))}
        {rows.length > view.length && (
          <Button variant="ghost" className="mt-2 w-full" onClick={() => setChat({ limit: chat.limit + 300 })}>
            Показати ще ({rows.length - view.length})
          </Button>
        )}
        {!rows.length && <div className="py-8 text-center text-fg-3">{messages.length ? 'Нічого не знайдено.' : 'Чату за цей день немає.'}</div>}
      </div>
      <ChatFoot />
    </>
  )
}

const ChatRow = memo(function ChatRow({ m, q, sel, picking }: { m: ChatMessage; q: string; sel: boolean; picking: boolean }) {
  const reply = useEditor(s => (m.reply ? s.msgMap.get(m.reply) : undefined))
  const text = quoteOf(m)

  const onClick = () => {
    const s = useEditor.getState()
    if (s.pickingQuoteIdx !== null) {
      const idx = s.pickingQuoteIdx
      s.mutate(p => {
        const b = s.blocks.find(x => x.id === 'quotes')
        const arr = itemsOf(p, b) as Record<string, unknown>[]
        const qt = arr[idx]
        if (qt) Object.assign(qt, { message_id: m.id, sender: m.sender, time: m.time, text })
      })
      s.setPicking(null)
      s.toast('Цитату замінено')
      return
    }
    s.toggleSelect(m.id)
  }

  return (
    <div
      role="listitem"
      tabIndex={0}
      draggable
      aria-pressed={picking ? undefined : sel}
      onClick={onClick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
      onDragStart={e => {
        e.dataTransfer.setData(MSG_MIME, String(m.id))
        e.dataTransfer.effectAllowed = 'copy'
        if (text) e.dataTransfer.setData('text/plain', `«${text}»`)
      }}
      className={cn(
        'mb-1 cursor-default rounded-md border border-transparent px-3 py-2 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60',
        sel && 'border-line bg-hover',
        m.fwd && 'text-fg-2',
      )}
    >
      {reply && <div className="mb-1 truncate border-l-2 border-line pl-2 text-xs text-fg-3">↪ {reply.sender}: {plain(reply.text)}</div>}
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="truncate text-xs font-medium text-fg-2">{m.fwd ? `↪ ${m.fwd}` : m.sender}</span>
        <span className="text-xs text-fg-3 tabular-nums">{m.time}</span>
      </div>
      {m.media_id && <MediaThumb id={m.media_id} />}
      {m.desc && <div className="mb-1 text-xs text-fg-3">ШІ: {m.desc}</div>}
      {text && <div className="whitespace-pre-wrap">{highlight(text, q)}</div>}
    </div>
  )
})

export function MediaThumb({ id, className }: { id: string; className?: string }) {
  const { ref, media } = useLazyMedia(id)
  return (
    <div ref={ref} title={media?.desc ?? undefined} className={cn('mb-1 h-24 w-36 overflow-hidden rounded-md bg-surface', className)}>
      {media?.data &&
        (media.kind === 'gif' || media.kind === 'video_sticker' ? (
          <video src={media.data} autoPlay loop muted playsInline className="size-full object-cover" />
        ) : (
          <img src={media.data} alt="" className="size-full object-cover" />
        ))}
      {media?.kind === 'animated_sticker' && <span className="grid size-full place-items-center text-xl">{media.emoji || '🙂'}</span>}
    </div>
  )
}

function ChatFoot() {
  const selected = useEditor(s => s.selected)
  const msgMap = useEditor(s => s.msgMap)
  const active = useEditor(s => s.activeEditor)
  const { clearSelection, toast } = useEditor.getState()
  const ms = selected.map(id => msgMap.get(id)).filter((m): m is ChatMessage => !!m).sort((a, b) => a.id - b.id)
  const withText = ms.filter(m => quoteOf(m))
  const withMedia = ms.filter(m => m.media_id && !m.fwd)
  return (
    <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-t border-line px-3 py-2">
      <span className="flex-1 text-xs text-fg-3">{ms.length ? `Вибрано: ${ms.length}` : 'Клікніть повідомлення'}</span>
      {ms.length > 0 && (
        <Button variant="ghost" size="sm" onClick={clearSelection}>
          Скинути
        </Button>
      )}
      {withText.length > 0 && active && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            active.insertQuote(withText.map(m => `«${quoteOf(m)}»`).join(' '))
            clearSelection()
            toast('Цитату вставлено')
          }}
        >
          Вставити цитату
        </Button>
      )}
      {withMedia.length > 0 && active?.allowMedia && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            active.insertMedia(withMedia.map(m => m.media_id!))
            clearSelection()
            toast('Медіа вставлено в текст')
          }}
        >
          Медіа в текст
        </Button>
      )}
      {ms.length > 1 && (
        <Button size="sm" onClick={() => openArticleFrom(ms.map(m => m.id))}>
          Стаття з фрагмента
        </Button>
      )}
    </div>
  )
}
