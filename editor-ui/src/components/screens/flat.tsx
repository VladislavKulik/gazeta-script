// Паттерн 2 — плоский список / форма в духе Substack: тонкие разделители 1px, одна типографика, без коробок.
// Из этих деталей собраны все разделы, кроме документов (Новини, Додаткові блоки).
import { GripVertical } from 'lucide-react'
import { useEffect, useRef, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useSortable } from './common'

/** Поле формы: подпись → поле, без рамки вокруг */
export function Field({ label, htmlFor, hint, children, className }: { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-6', className)}>
      <label htmlFor={htmlFor} className="mb-2 block text-xs text-fg-3">
        {label}
      </label>
      {children}
      {hint && <div className="mt-2 text-xs text-fg-3">{hint}</div>}
    </div>
  )
}

/** Подзаголовок группы полей внутри формы */
export const FormSection = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section className="border-t border-line pt-6 pb-2">
    <div className="mb-4 flex min-h-ctl items-center justify-between gap-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {action}
    </div>
    {children}
  </section>
)

/** Ctrl+B / Ctrl+I в текстовых полях — **жирний** / *курсив* (тот же markdown, что читает render.py) */
export const mdKeys = (set: (v: string) => void) => (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const k = e.key.toLowerCase()
  const mark = k === 'b' || k === 'и' ? '**' : k === 'i' || k === 'ш' ? '*' : null
  if (!mark) return
  e.preventDefault()
  const t = e.currentTarget
  const { selectionStart: a, selectionEnd: z, value: v } = t
  const wrapped = v.slice(a - mark.length, a) === mark && v.slice(z, z + mark.length) === mark
  const next = wrapped ? v.slice(0, a - mark.length) + v.slice(a, z) + v.slice(z + mark.length) : v.slice(0, a) + mark + v.slice(a, z) + mark + v.slice(z)
  set(next)
  const shift = wrapped ? -mark.length : mark.length
  requestAnimationFrame(() => t.setSelectionRange(a + shift, z + shift))
}

/** Многострочное поле без рамки, растущее по содержимому — текст пункта прямо в строке списка */
export function AutoText({
  value,
  onValue,
  className,
  autoFocus,
  ...rest
}: { value: string; onValue: (v: string) => void } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const t = ref.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = t.scrollHeight + 'px'
  }, [value])
  useEffect(() => {
    if (!autoFocus || !ref.current) return
    const t = ref.current
    t.focus()
    t.setSelectionRange(t.value.length, t.value.length)
    t.scrollIntoView({ block: 'nearest' })
  }, [autoFocus])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={e => onValue(e.target.value)}
      onKeyDown={mdKeys(onValue)}
      className={cn('block w-full resize-none overflow-hidden bg-transparent text-base leading-6 text-fg outline-none placeholder:text-fg-3', className)}
      {...rest}
    />
  )
}

/** Тихая иконка-действие строки (видна при наведении / фокусе) */
export const RowAction = ({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) => (
  <Button variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClick} className="text-fg-3 hover:text-fg">
    {children}
  </Button>
)

/** Плоский список: строки через разделитель 1px, ⋮⋮ и Alt+↑/↓ для порядка, действия по наведению */
export function FlatList<T>({
  items,
  rowKey,
  onMove,
  render,
  actions,
  label,
}: {
  items: T[]
  rowKey?: (it: T, i: number) => string | number
  onMove?: (from: number, to: number) => void
  render: (it: T, i: number) => ReactNode
  actions?: (it: T, i: number) => ReactNode
  label: string
}) {
  const { rowProps, gripProps } = useSortable(items.length, onMove ?? (() => {}))
  return (
    <div role="list" aria-label={label} className="border-t border-line">
      {items.map((it, i) => {
        const rp = onMove ? rowProps(i) : null
        return (
          <div
            key={rowKey ? rowKey(it, i) : i}
            role="listitem"
            data-flat-row
            {...(rp ?? {})}
            onKeyDown={e => {
              // Alt+↑/↓ — из любого поля строки; фокус уходит вместе со строкой
              if (!onMove || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
              const to = e.key === 'ArrowUp' ? i - 1 : i + 1
              if (to < 0 || to >= items.length) return
              e.preventDefault()
              onMove(i, to)
              requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('[data-flat-row]')[to]?.querySelector<HTMLElement>('textarea, input, button')?.focus())
            }}
            className={cn('group relative flex items-start gap-2 border-b border-line py-3', rp?.className)}
          >
            {onMove ? (
              <span
                {...gripProps(i)}
                title="Перетягніть, щоб змінити порядок (або Alt+↑/↓ у полі)"
                aria-hidden
                className="mt-1 -ml-8 grid size-6 shrink-0 cursor-grab place-items-center rounded-md text-fg-3 opacity-0 group-hover:opacity-100 hover:bg-hover"
              >
                <GripVertical className="size-4" />
              </span>
            ) : null}
            <div className="min-w-0 flex-1">{render(it, i)}</div>
            {actions && <div className="flex shrink-0 items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">{actions(it, i)}</div>}
          </div>
        )
      })}
    </div>
  )
}

/** Мета-строка под текстом: «Автор · Час» */
export const Meta = ({ parts }: { parts: (string | undefined | null)[] }) => (
  <div className="mt-1 text-xs text-fg-3">{parts.filter(Boolean).join(' · ') || '—'}</div>
)
