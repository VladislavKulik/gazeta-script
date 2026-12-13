import { useEffect } from 'react'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'
import { Main } from './Main'
import { RightPanel } from './right/RightPanel'
import { StepLog } from './StepLog'
import { Topbar } from './Topbar'
import { Tree } from './Tree'

const NARROW = '(max-width: 1050px)'

/** Экран 2: топбар · дерево · документ · правая панель · журнал шагов */
export function Workspace() {
  const panels = useEditor(s => s.panels)

  // узкое окно: панели накрывают редактор и по умолчанию закрыты
  useEffect(() => {
    const mq = window.matchMedia(NARROW)
    const sync = () => useEditor.setState({ panels: mq.matches ? { left: false, right: false } : { left: true, right: true } })
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const closeOverlays = () => {
    if (window.matchMedia(NARROW).matches) useEditor.setState({ panels: { left: false, right: false } })
  }

  return (
    <div className="flex h-full flex-col">
      <Topbar />
      <div className="relative flex min-h-0 flex-1">
        <aside
          className={cn(
            'w-[264px] shrink-0 max-[1280px]:w-[232px] border-r border-line bg-bg max-[1050px]:absolute max-[1050px]:inset-y-0 max-[1050px]:left-0 max-[1050px]:z-20 max-[1050px]:shadow-xl',
            !panels.left && 'hidden',
          )}
          aria-label="Розділи випуску"
        >
          <Tree />
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto" onMouseDown={closeOverlays}>
          <Main />
        </main>
        <aside
          className={cn(
            'flex w-[340px] shrink-0 max-[1280px]:w-[300px] flex-col border-l border-line bg-bg max-[1050px]:absolute max-[1050px]:inset-y-0 max-[1050px]:right-0 max-[1050px]:z-20 max-[1050px]:shadow-xl',
            !panels.right && 'hidden',
          )}
          aria-label="Чат, перевірка, версії"
        >
          <RightPanel />
        </aside>
      </div>
      <StepLog />
    </div>
  )
}
