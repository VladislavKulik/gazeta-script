import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useEditor } from '@/store/editor'

/** Журнал шагов export / generate / render внизу окна. Строки приходят из Python через window.EDITOR.log */
export function StepLog() {
  const logs = useEditor(s => s.logs)
  const open = useEditor(s => s.logOpen)
  const running = useEditor(s => s.running)
  const setOpen = useEditor(s => s.setLogOpen)
  const pre = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight
  }, [logs, open])

  return (
    <div className="shrink-0 border-t border-line">
      <button
        className="flex h-tag w-full items-center gap-1 px-3 text-xs text-fg-3 hover:text-fg"
        aria-expanded={open}
        onClick={() => setOpen()}
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        Журнал кроків
        {running && <span className="ml-2 text-fg-2">· виконується {running.step}…</span>}
      </button>
      {open && (
        <pre ref={pre} className="m-0 max-h-48 overflow-y-auto px-4 pb-3 font-mono text-xs whitespace-pre-wrap text-fg-2">
          {logs.join('\n') || 'Журнал порожній.'}
        </pre>
      )}
    </div>
  )
}
