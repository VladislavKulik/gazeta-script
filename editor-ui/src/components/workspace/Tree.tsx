import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { blockHidden, isListBlock, itemsOf, type TreeBlock } from '@/lib/paper'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { hasWarn, useEditor } from '@/store/editor'

/** Левый сайдбар: «← Усі випуски» + дерево разделов в стиле VS Code */
export function Tree() {
  const blocks = useEditor(s => s.blocks)
  const paper = useEditor(s => s.paper)
  const showLauncher = useEditor(s => s.showLauncher)

  // ↑/↓ — по видимым строкам дерева
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')]
    const i = rows.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    e.preventDefault()
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }

  return (
    <div className="flex h-full flex-col">
      <button
        onClick={() => void showLauncher()}
        className="mx-2 mt-2 flex h-ctl items-center gap-2 rounded-md px-2 text-sm text-fg-2 hover:bg-hover hover:text-fg"
        title="До списку випусків"
      >
        <ChevronLeft className="size-4" /> Усі випуски
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div role="tree" aria-label="Розділи" className="p-2" onKeyDown={onKeyDown}>
          {paper ? blocks.map(b => <TreeNode key={b.id} b={b} />) : <div className="px-2 py-3 text-fg-3">Газети на цю дату ще немає.</div>}
        </div>
      </div>
    </div>
  )
}

function TreeNode({ b }: { b: TreeBlock }) {
  const paper = useEditor(s => s.paper)
  const view = useEditor(s => s.view)
  const check = useEditor(s => s.check)
  const open = useEditor(s => !!s.expanded[b.id])
  const { toggleExpanded, openView } = useEditor.getState()

  const isList = isListBlock(b)
  const items = isList ? itemsOf(paper, b) : []
  const hid = blockHidden(paper, b.id)
  // точка у раздела; у свёрнутого списка — если замечания есть у детей
  const showWarn = hasWarn(check, b.id) && (!isList || !open)

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      void openView(b.id)
    } else if (isList && ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open))) {
      e.preventDefault()
      toggleExpanded(b.id)
    }
  }

  return (
    <div>
      <div
        role="treeitem"
        tabIndex={0}
        aria-expanded={isList ? open : undefined}
        aria-selected={view === b.id}
        data-vid={b.id}
        title={hid ? 'Приховано в цьому випуску (Випуск → Розділи газети)' : undefined}
        onClick={() => void openView(b.id)}
        onKeyDown={onKey}
        className={cn(
          'group flex h-ctl cursor-default items-center gap-1 rounded-md pr-2 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60',
          view === b.id && 'bg-hover text-fg',
          view !== b.id && 'text-fg-2',
          hid && 'text-fg-3',
        )}
      >
        <span
          className={cn('grid size-6 shrink-0 place-items-center text-fg-3', !isList && 'invisible')}
          onClick={e => {
            e.stopPropagation()
            toggleExpanded(b.id)
          }}
          aria-hidden
        >
          <ChevronRight className={cn('size-3.5', open && 'rotate-90')} />
        </span>
        <span className="min-w-0 flex-1 truncate">{b.title}</span>
        {hid && <span className="text-xs text-fg-3">приховано</span>}
        {showWarn && <WarnDot />}
        {isList && <span className="text-xs text-fg-3 tabular-nums">{items.length}</span>}
        {b.raw && <span className="text-xs text-fg-3">JSON</span>}
      </div>
      {isList && open && (
        <div role="group">
          {items.map((it, idx) => {
            const vid = `${b.id}::${idx}`
            const label = b.strings
              ? plain(it) || `Пункт ${idx + 1}`
              : plain((it as Record<string, unknown>)[b.item_title || 'title'] ?? (it as Record<string, unknown>).text) || '(без назви)'
            return (
              <div
                key={vid}
                role="treeitem"
                tabIndex={0}
                aria-selected={view === vid}
                data-vid={vid}
                onClick={() => void openView(vid)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void openView(vid)
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault()
                    toggleExpanded(b.id, false)
                    document.querySelector<HTMLElement>(`[data-vid="${CSS.escape(b.id)}"]`)?.focus()
                  }
                }}
                className={cn(
                  'flex h-ctl cursor-default items-center gap-2 rounded-md pr-2 pl-8 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60',
                  view === vid ? 'bg-hover text-fg' : 'text-fg-2',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {hasWarn(check, b.id, idx) && <WarnDot />}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export const WarnDot = () => <span className="size-1.5 shrink-0 rounded-full bg-warn" title="Є зауваження" aria-label="Є зауваження" />
