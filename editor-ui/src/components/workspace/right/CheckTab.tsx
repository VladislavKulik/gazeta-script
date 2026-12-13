import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'

const DOT: Record<string, string> = { error: 'bg-danger', warn: 'bg-warn', info: 'bg-fg-3' }

/** «Перевірка»: список замечаний с переходом к месту */
export function CheckTab() {
  const check = useEditor(s => s.check)
  const blocks = useEditor(s => s.blocks)
  const { refreshCheck, openView } = useEditor.getState()

  const go = (block: string | null, item: number | null) => {
    const b = blocks.find(z => z.id === block)
    if (!b) return
    void openView((b.list || b.strings) && item != null ? `${block}::${item}` : b.id)
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {check.length ? (
          check.map((x, i) => (
            <button
              key={i}
              onClick={() => go(x.block, x.item)}
              className="flex w-full items-start gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-hover"
            >
              <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', DOT[x.level] ?? 'bg-warn')} />
              <span className="min-w-0">
                <span className="block">{x.text}</span>
                <span className="block text-xs text-fg-3">{blocks.find(b => b.id === x.block)?.title ?? ''}</span>
              </span>
            </button>
          ))
        ) : (
          <div className="py-8 text-center text-fg-3">Зауважень немає.</div>
        )}
      </div>
      <div className="flex h-12 shrink-0 items-center gap-2 border-t border-line px-3">
        <span className="flex-1 text-xs text-fg-3">Оновлюється автоматично</span>
        <Button variant="ghost" size="sm" onClick={() => void refreshCheck()}>
          Перевірити
        </Button>
      </div>
    </>
  )
}
