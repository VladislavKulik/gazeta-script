import { useEffect } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Toasts } from '@/components/common/Toasts'
import { Launcher } from '@/components/launcher/Launcher'
import { NewIssueDialog } from '@/components/launcher/NewIssueDialog'
import { Workspace } from '@/components/workspace/Workspace'
import { Modals } from '@/components/modals/Modals'
import { useEditor } from '@/store/editor'

export default function App() {
  const booted = useEditor(s => s.booted)
  const bootError = useEditor(s => s.bootError)
  const screen = useEditor(s => s.screen)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void useEditor.getState().flush()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <TooltipProvider delayDuration={400}>
      {!booted ? (
        <div className="grid h-full place-items-center text-fg-3">Підключення до редактора…</div>
      ) : bootError ? (
        <div className="grid h-full place-items-center text-danger">Помилка запуску: {bootError}</div>
      ) : screen === 'launcher' ? (
        <Launcher />
      ) : (
        <Workspace />
      )}
      <NewIssueDialog />
      <Modals />
      <ConfirmDialog />
      <Toasts />
    </TooltipProvider>
  )
}
