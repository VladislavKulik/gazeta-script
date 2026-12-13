import { useEditor } from '@/store/editor'

/** Тосты внизу по центру; с действием («Скасувати») живут дольше */
export function Toasts() {
  const toasts = useEditor(s => s.toasts)
  const dismiss = useEditor(s => s.dismissToast)
  const logOpen = useEditor(s => s.logOpen && s.screen === 'workspace')
  return (
    <div
      style={{ bottom: logOpen ? 232 : 40 }}
      className="pointer-events-none fixed left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className="pointer-events-auto flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2 text-sm shadow-lg">
          <span>{t.msg}</span>
          {t.action && (
            <button
              className="font-medium text-fg underline-offset-2 hover:underline"
              onClick={() => {
                t.run?.()
                dismiss(t.id)
              }}
            >
              {t.action}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
