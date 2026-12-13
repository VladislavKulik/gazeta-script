import { ExternalLink, MoreHorizontal, PanelLeft, PanelRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { fmtDate, localISO } from '@/lib/text'
import { useEditor, type SaveStatus } from '@/store/editor'

const STATUS: Record<SaveStatus, string> = { saved: 'Збережено', dirty: 'Зміни…', saving: 'Зберігаю…', err: 'Не збережено!', '': '' }

export function Topbar() {
  const date = useEditor(s => s.date)
  const panels = useEditor(s => s.panels)
  const setPanel = useEditor(s => s.setPanel)
  const status = useEditor(s => s.saveStatus)
  const running = useEditor(s => s.running)
  const quick = useEditor(s => s.build.quick)
  const template = useEditor(s => s.paper?.template)
  const templates = useEditor(s => s.templates)
  const paper = useEditor(s => s.paper)
  const mock = useEditor(s => s.mock)
  const { runStep, openPaper, setNewIssueOpen, openView, setLogOpen } = useEditor.getState()

  const tplName = templates.find(t => t.id === (template || ''))?.name || template || 'Стандартний'
  const buildHint = `Зібрати газету · шаблон: ${tplName}${quick ? ' · без PDF' : ' · з PDF'}`

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-2">
      <div className="flex flex-1 items-center gap-2">
        <IconBtn label="Сховати/показати меню" active={panels.left} onClick={() => setPanel('left')}>
          <PanelLeft />
        </IconBtn>
        <span className="text-sm font-semibold">Вісник</span>
        {mock && <span className="rounded-sm border border-line px-2 text-xs text-fg-3">мок</span>}
      </div>

      <div className="truncate text-sm text-fg-2">{date ? `Випуск · ${fmtDate(date)}` : 'Випуск'}</div>

      <div className="flex flex-1 items-center justify-end gap-2">
        <span
          className={cn('mr-1 text-xs', status === 'err' ? 'text-danger' : 'text-fg-3')}
          role="status"
          aria-live="polite"
        >
          {STATUS[status]}
        </span>
        <IconBtn label="Відкрити зібрану газету в браузері" onClick={() => void openPaper()}>
          <ExternalLink />
        </IconBtn>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button disabled={!!running || !date} onClick={() => void runStep('render')}>
              {running?.step === 'render' ? 'Збираю…' : 'Зібрати'}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{buildHint}</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          {/* без всплывающей подсказки: после закрытия меню фокус возвращается на кнопку и подсказка «залипала» */}
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Ще дії: новий випуск, експорт, генерація">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onSelect={() => setNewIssueOpen(localISO())}>Новий випуск…</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!!running} onSelect={() => void runStep('export')}>
              Експорт чату<DropdownMenuShortcut>крок 1</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!!running} onSelect={() => void runStep('generate')}>
              Згенерувати моделлю<DropdownMenuShortcut>крок 2</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!paper} onSelect={() => void openView('issue')}>
              Шаблон і збирання…<DropdownMenuShortcut>Випуск</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setLogOpen(true)}>Журнал кроків</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconBtn label="Сховати/показати праву панель" active={panels.right} onClick={() => setPanel('right')}>
          <PanelRight />
        </IconBtn>
      </div>
    </header>
  )
}

function IconBtn({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={active}
          className={cn(active !== undefined && active && 'text-fg')}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
