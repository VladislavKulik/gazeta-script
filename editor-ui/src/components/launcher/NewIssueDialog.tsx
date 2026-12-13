import { uk } from 'date-fns/locale'
import { CalendarDays } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { fmtDate, isoOf } from '@/lib/text'
import { useEditor } from '@/store/editor'

/** «Новий випуск»: подписи кнопок зависят от того, что уже есть на выбранную дату */
export function NewIssueDialog() {
  const preset = useEditor(s => s.newIssueOpen)
  const setOpen = useEditor(s => s.setNewIssueOpen)
  const dates = useEditor(s => s.dates)
  const make = useEditor(s => s.newIssue)
  const [date, setDate] = useState('')
  const [pick, setPick] = useState(false)
  useEffect(() => {
    if (preset) setDate(preset)
  }, [preset])

  const have = dates.find(x => x.date === date)
  const [info, emptyLabel, genLabel] = have?.paper
    ? ['На цю дату газета вже є.', 'Відкрити', 'Перегенерувати…']
    : have?.chat
      ? ['Чат за цю дату вже експортовано.', 'Створити порожній', 'Згенерувати моделлю']
      : ['Чату за цю дату ще немає — спершу буде експортовано чат.', 'Експорт чату + порожній', 'Експорт чату + генерація']
  const selected = date ? new Date(date + 'T12:00') : undefined

  return (
    <Dialog open={!!preset} onOpenChange={o => !o && setOpen(false)}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Новий випуск</DialogTitle>
          <DialogDescription role="status">{info}</DialogDescription>
        </DialogHeader>
        <Popover open={pick} onOpenChange={setPick}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="justify-start" aria-label="Дата випуску">
              <CalendarDays /> {date ? fmtDate(date) : 'Оберіть дату'}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              selected={selected}
              defaultMonth={selected}
              locale={uk}
              weekStartsOn={1}
              onSelect={d => {
                if (d) setDate(isoOf(d.getFullYear(), d.getMonth(), d.getDate()))
                setPick(false)
              }}
            />
          </PopoverContent>
        </Popover>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Скасувати
          </Button>
          <Button variant="outline" disabled={!date} onClick={() => void make(date, false)}>
            {emptyLabel}
          </Button>
          <Button disabled={!date} onClick={() => void make(date, true)}>
            {genLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
