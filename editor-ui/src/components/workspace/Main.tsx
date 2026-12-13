import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, SectionHead } from '@/components/screens/common'
import { DialogueScreen, HeroScreen, IssueScreen, QuotesScreen, RawScreen, StringsScreen, WordScreen } from '@/components/screens/FlatScreens'
import { CustomItem } from '@/components/screens/ItemScreens'
import { ListScreen } from '@/components/screens/ListScreen'
import { NewsItem } from '@/components/screens/NewsItem'
import { BLOCK_RUBRIC, SECTION_DEFS, blockHidden, getIn, itemsOf, layoutOf, setIn, type Json, type TreeBlock } from '@/lib/paper'
import { isListBlock, useActiveBlock, useEditor } from '@/store/editor'

/** Центральная колонка: экран раздела или элемента */
export function Main() {
  const paper = useEditor(s => s.paper)
  const view = useEditor(s => s.view)
  const date = useEditor(s => s.date)
  const b = useActiveBlock()
  const { runStep } = useEditor.getState()

  if (!paper)
    return (
      <Doc>
        <div className="py-16 text-center text-fg-2">
          <p className="mb-4">Для цієї дати ще немає газети.</p>
          <div className="flex justify-center gap-2">
            <Button variant="outline" onClick={() => void runStep('export', date ?? undefined)}>
              Експорт чату
            </Button>
            <Button onClick={() => void runStep('generate', date ?? undefined)}>Згенерувати моделлю</Button>
          </div>
        </div>
      </Doc>
    )
  if (!b) return null

  const [, idxStr] = view.split('::')
  const idx = idxStr === undefined ? -1 : +idxStr

  return (
    <Doc key={`${date}|${view}`}>
      <HiddenBanner bid={b.id} />
      <Screen b={b} idx={idx} />
    </Doc>
  )
}

const Doc = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[720px] px-12 py-10">{children}</div>

function Screen({ b, idx }: { b: TreeBlock; idx: number }) {
  const paper = useEditor(s => s.paper)
  const exists = useEditor(s => (b.path ? getIn(s.paper, b.path) !== undefined : true))
  if (b.special === 'word') return <WordScreen />
  if (b.raw) return <RawScreen b={b} />
  if (!exists && b.create !== undefined)
    return (
      <>
        <SectionHead title={b.title} />
        <Empty>
          <p className="mb-4">Цього блока ще немає у випуску.</p>
          <Button onClick={() => useEditor.getState().mutate(p => setIn(p as Json, b.path, structuredClone(b.create)))}>Створити блок</Button>
        </Empty>
      </>
    )
  // паттерн 2: плоские списки без отдельных экранов пункта (из дерева b::i — фокус на строке)
  if (b.strings) return <StringsScreen b={b} focus={idx} />
  if (b.id === 'quotes') return <QuotesScreen b={b} focus={idx} />
  // паттерн 1: документы
  if (isListBlock(b)) {
    if (idx < 0) return <ListScreen b={b} />
    if (idx >= itemsOf(paper, b).length) return <Empty>Елемент не знайдено.</Empty>
    if (b.id === 'news') return <NewsItem b={b} idx={idx} />
    return <CustomItem b={b} idx={idx} />
  }
  if (b.id === 'issue') return <IssueScreen b={b} />
  if (b.id === 'hero') return <HeroScreen b={b} />
  if (b.id === 'dialogue') return <DialogueScreen b={b} />
  return <RawScreen b={b} />
}

function HiddenBanner({ bid }: { bid: string }) {
  const paper = useEditor(s => s.paper)
  if (!blockHidden(paper, bid)) return null
  const show = () => {
    const s = useEditor.getState()
    s.mutate(p => {
      const lay = layoutOf(p)
      const key = BLOCK_RUBRIC[bid]
      lay.hidden.delete(key)
      const sec = SECTION_DEFS.find(x => x.rubrics?.some(([k]) => k === key))
      if (sec) lay.hidden.delete(sec.key)
      if (lay.order.join() === SECTION_DEFS.map(x => x.key).join() && !lay.hidden.size) delete p.layout
      else p.layout = { order: lay.order, hidden: [...lay.hidden] }
    })
    s.toast('Рубрику знову показано')
  }
  return (
    <div className="mb-6 flex items-center justify-between gap-4 border-b border-line pb-3 text-sm text-fg-2">
      <span>Рубрику приховано в цьому випуску — у газету вона не потрапить.</span>
      <Button variant="outline" size="sm" onClick={show}>
        Показати в газеті
      </Button>
    </div>
  )
}
