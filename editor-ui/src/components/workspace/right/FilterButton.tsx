import { Filter } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export type FilterEntry =
  | '-'
  | { section: string }
  | { label: string; checked: boolean; note?: string; onToggle: () => void }
  | { label: string; reset: true; onReset: () => void }

/** Компактная кнопка «Фільтр» (воронка + счётчик активных фильтров). Меню не закрывается при переключении. */
export function FilterButton({ active, title = 'Фільтр', items }: { active: number; title?: string; items: FilterEntry[] }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={title}
          title={active ? `${title}: активних ${active}` : title}
          className={cn('relative shrink-0', active > 0 && 'bg-hover text-fg')}
        >
          <Filter />
          {active > 0 && (
            <span aria-hidden className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-fg text-[10px] leading-none font-semibold text-bg">
              {active}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-56">
        {items.map((it, i) => {
          if (it === '-') return <DropdownMenuSeparator key={i} />
          if ('section' in it) return <DropdownMenuLabel key={i} className="text-xs text-fg-3">{it.section}</DropdownMenuLabel>
          if ('reset' in it)
            return (
              <DropdownMenuItem key={i} disabled={!active} onSelect={e => { e.preventDefault(); it.onReset() }}>
                {it.label}
              </DropdownMenuItem>
            )
          return (
            <DropdownMenuCheckboxItem key={i} checked={it.checked} onSelect={e => e.preventDefault()} onCheckedChange={it.onToggle}>
              <span className="flex-1 truncate">{it.label}</span>
              {it.note && <span className="text-xs text-fg-3">{it.note}</span>}
            </DropdownMenuCheckboxItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
