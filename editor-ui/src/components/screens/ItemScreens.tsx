import { useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DocEditor } from '@/editor/DocEditor'
import { docOf, fieldsOf } from '@/editor/convert'
import { itemsOf, type TreeBlock } from '@/lib/paper'
import { plain, shorten } from '@/lib/text'
import { useEditor } from '@/store/editor'
import { Breadcrumbs, DeleteButton, mutateList, removeItem, useTakeAutofocus } from './common'
import { CUSTOM_TYPES } from './ListScreen'

type Rec = Record<string, unknown>

/** Паттерн 1 — документ: «Додаткові блоки» (заголовок H1 і текст в одному потоці, тиха строка метаданих) */
export function CustomItem({ b, idx }: { b: TreeBlock; idx: number }) {
  const paper = useEditor(s => s.paper)
  const docRev = useEditor(s => s.docRev)
  const autofocus = useTakeAutofocus()
  const arr = itemsOf(paper, b) as Rec[]
  const it = arr[idx]
  const [initial] = useState(() => (it ? docOf({ title: it.title as string, text: it.text as string, blocks: it.blocks, doc_blocks: it.doc_blocks }, 'text', false) : []))
  if (!it) return null
  const set = (k: string, v: unknown) => mutateList(b, a => ((a[idx] as Rec)[k] = v))
  const types = [...new Set([...Object.keys(CUSTOM_TYPES), String(it.type || 'announce')])]

  return (
    <>
      <Breadcrumbs b={b} current={shorten(plain(it.title) || '(без назви)', 60)} />
      <div className="mb-6 flex min-h-ctl items-center gap-3 text-sm">
        <span className="text-fg-3">Тип</span>
        <Select value={String(it.type || 'announce')} onValueChange={v => set('type', v)}>
          <SelectTrigger className="h-ctl w-auto gap-1 border-0 bg-transparent px-2 text-fg shadow-none hover:bg-hover" aria-label="Тип блока">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {types.map(t => (
              <SelectItem key={t} value={t}>
                {CUSTOM_TYPES[t] ?? t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <input
          aria-label="Дата / підпис"
          placeholder="Дата / підпис"
          value={String(it.meta ?? '')}
          onChange={e => set('meta', e.target.value)}
          className="h-ctl min-w-0 flex-1 rounded-md bg-transparent px-2 text-fg outline-none placeholder:text-fg-3 hover:bg-hover focus:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60"
        />
        <div className="ml-auto shrink-0">
          <DeleteButton onClick={() => removeItem(b, idx)} />
        </div>
      </div>
      <DocEditor
        key={docRev}
        initial={initial}
        allowMedia={false}
        autofocus={autofocus}
        onChange={doc => {
          const f = fieldsOf(doc)
          const cur = itemsOf(useEditor.getState().paper, b)[idx] as Rec | undefined
          if (!cur) return
          if (f.title === cur.title && f.body === cur.text && JSON.stringify(f.doc_blocks) === JSON.stringify(cur.doc_blocks ?? null)) return
          mutateList(b, a => Object.assign(a[idx] as Rec, { title: f.title, text: f.body, blocks: f.body_blocks, doc_blocks: f.doc_blocks }))
        }}
      />
    </>
  )
}
