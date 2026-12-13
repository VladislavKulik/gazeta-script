import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { getIn, itemsOf, setList, type TreeBlock } from '@/lib/paper'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'

export function SectionHead({ title, sub, children }: { title: ReactNode; sub?: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex min-h-ctl items-center justify-between gap-4">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="truncate text-xl font-semibold">{title}</h1>
        {sub && <span className="shrink-0 text-sm text-fg-3">{sub}</span>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

export function Breadcrumbs({ b, current }: { b: TreeBlock; current: string }) {
  const openView = useEditor(s => s.openView)
  return (
    <nav className="mb-4 flex min-w-0 items-center gap-2 text-sm text-fg-3" aria-label="Шлях">
      <button className="shrink-0 hover:text-fg" onClick={() => void openView(b.id)}>
        {b.title}
      </button>
      <span>/</span>
      <span className="truncate text-fg-2">{current}</span>
    </nav>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="py-12 text-center text-fg-3">{children}</div>

export const DeleteButton = ({ onClick }: { onClick: () => void }) => (
  <Button variant="ghost" className="text-fg-2 hover:text-danger" onClick={onClick}>
    Видалити
  </Button>
)

/** Список раздела в черновике выпуска: изменить и записать (новости — с главной в content.headline) */
export function mutateList(b: TreeBlock, fn: (arr: unknown[]) => void) {
  useEditor.getState().mutate(p => {
    const arr = itemsOf(p, b)
    if (b.strings && !Array.isArray(getIn(p, b.path))) setList(p, b, arr)
    fn(arr)
    setList(p, b, arr)
  })
}

/** Удаление с тостом «Скасувати» — одно поведение для всех списков */
export function removeItem(b: TreeBlock, i: number, label = 'Видалено') {
  const s = useEditor.getState()
  const snap = structuredClone(itemsOf(s.paper, b))
  mutateList(b, arr => arr.splice(i, 1))
  void s.openView(b.id)
  s.toast(label, 'Скасувати', () => {
    mutateList(b, arr => arr.splice(0, arr.length, ...structuredClone(snap)))
    void useEditor.getState().openView(`${b.id}::${i}`)
  })
}

/** Порядок строк: перетаскивание за ⋮⋮ и Alt+↑/↓ на строке в фокусе */
export function useSortable(count: number, move: (from: number, to: number) => void) {
  const drag = useRef<number | null>(null)
  const [over, setOver] = useState<{ i: number; up: boolean } | null>(null)
  const rowProps = (i: number) => ({
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || !e.altKey) return
      if (e.key === 'ArrowUp' && i > 0) {
        e.preventDefault()
        move(i, i - 1)
      }
      if (e.key === 'ArrowDown' && i < count - 1) {
        e.preventDefault()
        move(i, i + 1)
      }
    },
    onDragOver: (e: React.DragEvent) => {
      if (drag.current === null) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      setOver({ i, up: e.clientY < r.top + r.height / 2 })
    },
    onDrop: (e: React.DragEvent) => {
      if (drag.current === null) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      let to = e.clientY < r.top + r.height / 2 ? i : i + 1
      const from = drag.current
      if (from < to) to--
      drag.current = null
      setOver(null)
      if (from !== to) move(from, to)
    },
    className: cn(over?.i === i && (over.up ? 'shadow-[inset_0_2px_0_var(--text-2)]' : 'shadow-[inset_0_-2px_0_var(--text-2)]')),
  })
  const gripProps = (i: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      drag.current = i
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', String(i))
    },
    onDragEnd: () => {
      drag.current = null
      setOver(null)
    },
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
  })
  return { rowProps, gripProps }
}

/** Перемещение элемента массива с фокусом на новой позиции */
export const moveIn = (arr: unknown[], from: number, to: number) => {
  arr.splice(to, 0, arr.splice(from, 1)[0])
}

/** Флаг «поставить курсор» после «Додати» — забирается один раз при открытии экрана */
export function useTakeAutofocus() {
  const [af] = useState(() => useEditor.getState().autofocus)
  useEffect(() => {
    if (af) useEditor.setState({ autofocus: false })
  }, [af])
  return af
}
