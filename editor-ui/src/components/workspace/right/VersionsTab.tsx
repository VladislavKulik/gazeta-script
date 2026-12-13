import { Button } from '@/components/ui/button'
import { useEditor } from '@/store/editor'

/** «Версії»: копии из data/backups/, восстановление — с подтверждением */
export function VersionsTab() {
  const backups = useEditor(s => s.backups)
  const restore = useEditor(s => s.restore)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {backups === null ? (
        <div className="py-8 text-center text-fg-3">Завантаження…</div>
      ) : !backups.length ? (
        <div className="py-8 text-center text-fg-3">Збережених версій ще немає.</div>
      ) : (
        backups.map(v => (
          <div key={v.name} className="flex h-row items-center gap-3 rounded-md px-3 hover:bg-hover">
            <div className="min-w-0 flex-1">
              <div className="text-sm tabular-nums">{v.time}</div>
              <div className="truncate text-xs text-fg-3">
                {v.title} · {v.articles} ст.
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void restore(v.name, v.time)}>
              Відновити
            </Button>
          </div>
        ))
      )}
    </div>
  )
}
