import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { fmtDate, isoOf, localISO } from '@/lib/text'
import { useEditor } from '@/store/editor'

/** Экран 1: выбор выпуска — список или календарь */
export function Launcher() {
  const mode = useEditor(s => s.issueMode)
  const setMode = useEditor(s => s.setIssueMode)
  const dates = useEditor(s => s.dates)
  const mock = useEditor(s => s.mock)
  const setNew = useEditor(s => s.setNewIssueOpen)

  return (
    <section className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[720px] px-6 py-8">
        <header className="mb-6 flex items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xl font-semibold">
              Вісник
              {mock && <span className="rounded-sm border border-line px-2 text-xs font-normal text-fg-3" title="Python не підключено — тестові дані">мок</span>}
            </div>
            <div className="mt-1 text-sm text-fg-2">Оберіть випуск для редагування або створіть новий</div>
          </div>
          <div className="flex items-center gap-2">
            <Tabs value={mode} onValueChange={v => setMode(v as 'list' | 'cal')}>
              <TabsList>
                <TabsTrigger value="list">Список</TabsTrigger>
                <TabsTrigger value="cal">Календар</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button onClick={() => setNew(localISO())}>
              <Plus /> Новий випуск
            </Button>
          </div>
        </header>
        {!dates.length ? (
          <div className="py-12 text-center text-fg-3">У папці data/ ще немає випусків. Натисніть «Новий випуск».</div>
        ) : mode === 'list' ? (
          <IssueList />
        ) : (
          <IssueCalendar />
        )}
      </div>
    </section>
  )
}

function IssueList() {
  const dates = useEditor(s => s.dates)
  const open = useEditor(s => s.openIssue)
  const today = localISO()
  const sorted = [...dates].sort((a, b) => b.date.localeCompare(a.date))
  return (
    <div className="flex flex-col">
      {sorted.map(it => (
        <button
          key={it.date}
          onClick={() => void open(it.date)}
          className="flex h-row items-center justify-between rounded-md px-3 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex items-baseline gap-2">
            <span className="text-sm">{fmtDate(it.date)}</span>
            {it.date === today && <span className="text-xs text-fg-2">Сьогодні</span>}
          </span>
          <span className={cn('text-xs', it.paper ? 'text-fg-2' : 'text-fg-3')}>
            {it.paper ? 'Газета' : it.chat ? 'Лише чат' : 'Порожньо'}
          </span>
        </button>
      ))}
    </div>
  )
}

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']

function IssueCalendar() {
  const { year: y, month: m } = useEditor(s => s.cal)
  const shift = useEditor(s => s.shiftMonth)
  const dates = useEditor(s => s.dates)
  const open = useEditor(s => s.openIssue)
  const setNew = useEditor(s => s.setNewIssueOpen)
  const first = new Date(y, m, 1)
  const days = new Date(y, m + 1, 0).getDate()
  const offset = (first.getDay() + 6) % 7
  const byIso = new Map(dates.map(x => [x.date, x]))
  const today = localISO()
  const now = new Date()
  const title = first.toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase())

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <Button variant="ghost" size="icon" aria-label="Попередній місяць" title="Попередній місяць" onClick={() => shift(-1)}>
          <ChevronLeft />
        </Button>
        <div className="flex items-center gap-2">
          <span className="text-base font-medium">{title}</span>
          {(y !== now.getFullYear() || m !== now.getMonth()) && (
            <Button variant="ghost" size="sm" onClick={() => shift('today')}>
              Сьогодні
            </Button>
          )}
        </div>
        <Button variant="ghost" size="icon" aria-label="Наступний місяць" title="Наступний місяць" onClick={() => shift(1)}>
          <ChevronRight />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WD.map(w => (
          <div key={w} className="py-1 text-center text-xs text-fg-3">
            {w}
          </div>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <div key={'e' + i} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const d = i + 1
          const iso = isoOf(y, m, d)
          const it = byIso.get(iso)
          const label = it ? fmtDate(iso) : `Створити випуск на ${fmtDate(iso)}`
          return (
            <button
              key={iso}
              title={label}
              aria-label={label}
              onClick={() => (it ? void open(iso) : setNew(iso))}
              className={cn(
                'flex h-16 flex-col justify-between rounded-md border p-2 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring',
                it ? 'border-line bg-surface' : 'border-transparent text-fg-3',
                iso === today && 'border-fg-3',
              )}
            >
              <span className={cn('text-sm', iso === today && 'font-semibold text-fg')}>{d}</span>
              {it && <span className="text-xs text-fg-2">{it.paper ? 'Випуск' : 'Чат'}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
