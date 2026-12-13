// Документ на BlockNote: живой лист в духе Miro Docs. Заголовок — первый блок H1 в потоке,
// markdown-шорткаты, «/»-меню, панель форматирования, хендлы «+» и «⋮⋮», drag-and-drop — из коробки.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { filterSuggestionItems } from '@blocknote/core'
import { uk } from '@blocknote/core/locales'
import {
  BasicTextStyleButton,
  CreateLinkButton,
  FormattingToolbar,
  FormattingToolbarController,
  useBlockNoteEditor,
  useSelectedBlocks,
  SuggestionMenuController,
  useCreateBlockNote,
} from '@blocknote/react'
import { BlockNoteView } from '@blocknote/shadcn'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { quoteOf } from '@/lib/text'
import { cn } from '@/lib/utils'
import { useEditor } from '@/store/editor'
import { MSG_MIME } from './blocks'
import type { BNBlock } from './convert'
import { DocSideMenuController, SlashMenu, TypeMenu, slashItems, type SlashItem } from './menus'
import { docSchema, docSchemaNoMedia, simpleSchema } from './schema'

const EMIT_DELAY = 250

interface Props {
  initial: BNBlock[]
  onChange: (doc: BNBlock[]) => void
  /** doc — статья / доп. блок; simple — «Коротко» и «Анекдоти» (абзацы, жирный, курсив) */
  mode?: 'doc' | 'simple'
  allowMedia?: boolean
  autofocus?: boolean
  className?: string
}

const dictionary = {
  ...uk,
  placeholders: { ...uk.placeholders, default: 'Пишіть текст або натисніть «/», щоб додати блок…', heading: 'Заголовок' },
}
const simpleDictionary = { ...uk, placeholders: { ...uk.placeholders, default: 'Пишіть текст…' } }

export function DocEditor({ initial, onChange, mode = 'doc', allowMedia = true, autofocus, className }: Props) {
  const simple = mode === 'simple'
  const schema = simple ? simpleSchema : allowMedia ? docSchema : docSchemaNoMedia
  const editor = useCreateBlockNote({
    schema,
    dictionary: (simple ? simpleDictionary : dictionary) as typeof uk,
    initialContent: (initial.length ? initial : [{ type: 'paragraph' }]) as any,
  }) as any

  // ── изменения: дебаунс 250 мс + принудительный сброс (смена экрана, Ctrl+S, закрытие окна) ──
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef(false)
  const emit = useCallback(() => {
    clearTimeout(timer.current)
    if (!pending.current) return
    pending.current = false
    onChangeRef.current(editor.document as BNBlock[])
  }, [editor])
  const [coverId, setCoverId] = useState<string | null>(null)
  const markCover = useCallback(() => {
    if (simple || !allowMedia) return
    const first = (editor.document as BNBlock[]).find(b => b.type === 'chatMedia' && b.props?.media_id)
    setCoverId(first?.id ?? null)
  }, [editor, simple, allowMedia])

  useEffect(() => {
    markCover()
    const onFlush = () => emit()
    window.addEventListener('editor:flush', onFlush)
    return () => {
      window.removeEventListener('editor:flush', onFlush)
      emit()
    }
  }, [emit, markCover])

  // ── регистрация для правой панели: «Вставити цитату», «Медіа в текст», «Замінити» цитату ──
  useEffect(() => {
    const after = () => {
      try {
        return editor.getTextCursorPosition().block
      } catch {
        const doc = editor.document
        return doc[doc.length - 1]
      }
    }
    const api = {
      allowMedia: allowMedia && !simple,
      insertQuote(text: string) {
        editor.insertBlocks([{ type: 'paragraph', content: text }], after(), 'after')
      },
      insertMedia(ids: string[]) {
        if (!allowMedia || simple || !ids.length) return
        editor.insertBlocks(ids.map(media_id => ({ type: 'chatMedia', props: { media_id, caption: '' } })), after(), 'after')
      },
      replaceText(from: string, to: string) {
        let done = false
        const walk = (bs: any[]) =>
          bs.forEach(b => {
            if (Array.isArray(b.content)) {
              const plain = b.content.map((n: any) => (n.type === 'link' ? n.content.map((x: any) => x.text).join('') : n.text)).join('')
              if (plain.includes(from)) {
                const hit = b.content.findIndex((n: any) => n.type === 'text' && n.text.includes(from))
                const content =
                  hit >= 0
                    ? b.content.map((n: any, i: number) => (i === hit ? { ...n, text: n.text.replace(from, to) } : n))
                    : [{ type: 'text', text: plain.replace(from, to), styles: {} }] // цитата через несколько стилей
                editor.updateBlock(b, { content })
                done = true
              }
            }
            if (b.children?.length) walk(b.children)
          })
        walk(editor.document)
        return done
      },
    }
    useEditor.setState({ activeEditor: api })
    return () => {
      if (useEditor.getState().activeEditor === api) useEditor.setState({ activeEditor: null })
    }
  }, [editor, allowMedia, simple])

  useEffect(() => {
    if (!autofocus) return
    const id = requestAnimationFrame(() => {
      try {
        editor.focus()
        const doc = editor.document
        // новая статья: курсор в пустой заголовок; иначе — в конец текста
        const first = doc[0]
        const emptyTitle = first?.type === 'heading' && !(first.content ?? []).length
        editor.setTextCursorPosition(emptyTitle ? first : doc[doc.length - 1], emptyTitle ? 'start' : 'end')
      } catch {
        /* редактор ещё не смонтирован */
      }
    })
    return () => cancelAnimationFrame(id)
  }, [editor, autofocus])

  // ── перетаскивание сообщения из чата: медиа → блок chatMedia, текст → цитата «…» ──
  const onDragOver = (e: DragEvent) => {
    if (e.dataTransfer.types.includes(MSG_MIME)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }
  const onDrop = (e: DragEvent) => {
    const id = +e.dataTransfer.getData(MSG_MIME)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    const m = useEditor.getState().msgMap.get(id)
    if (!m) return
    const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('.bn-block-outer') as HTMLElement | null
    const ref = (el?.dataset.id && editor.getBlock(el.dataset.id)) || editor.document[editor.document.length - 1]
    const r = el?.getBoundingClientRect()
    const place = r && e.clientY < r.top + r.height / 2 ? 'before' : 'after'
    if (m.media_id && !m.fwd && allowMedia && !simple) editor.insertBlocks([{ type: 'chatMedia', props: { media_id: m.media_id, caption: '' } }], ref, place)
    else if (quoteOf(m)) editor.insertBlocks([{ type: 'paragraph', content: `«${quoteOf(m)}»` }], ref, place)
  }

  // Ctrl+Shift+↑/↓ — блок вище / нижче, Ctrl+D — дублювати (як у меню ⋮⋮); заголовок статті не рухається
  const onKey = (e: React.KeyboardEvent) => {
    if (simple || !(e.ctrlKey || e.metaKey) || e.altKey) return
    const k = e.key.toLowerCase()
    let cur: any
    try {
      cur = editor.getTextCursorPosition().block
    } catch {
      return
    }
    const doc = editor.document
    const isTitle = cur.type === 'heading' && cur.props?.level === 1 && doc[0]?.id === cur.id
    if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      e.stopPropagation()
      if (isTitle) return
      const i = doc.findIndex((b: any) => b.id === cur.id)
      if (e.key === 'ArrowUp' && i > 1) editor.moveBlocksUp()
      if (e.key === 'ArrowDown' && i < doc.length - 1) editor.moveBlocksDown()
    } else if (!e.shiftKey && (k === 'd' || k === 'в')) {
      e.preventDefault()
      e.stopPropagation()
      if (isTitle) return
      const strip = (b: any): any => {
        const { id: _id, children, ...rest } = b
        return { ...rest, children: (children ?? []).map(strip) }
      }
      editor.insertBlocks([strip(cur)], cur, 'after')
    }
  }

  const getItems = useCallback(async (query: string) => filterSuggestionItems(slashItems(editor, { allowMedia: allowMedia && !simple }), query), [editor, allowMedia, simple])

  return (
    <div className={cn('doc-editor -mx-12', className)} onDragOverCapture={onDragOver} onDropCapture={onDrop} onKeyDownCapture={onKey}>
      {coverId && <style>{`.doc-editor [data-id="${CSS.escape(coverId)}"] .cm-cover{display:inline-flex}.doc-editor [data-id="${CSS.escape(coverId)}"] .cm-make-cover{display:none}`}</style>}
      <BlockNoteView
        editor={editor}
        theme="dark"
        slashMenu={false}
        sideMenu={false}
        formattingToolbar={false}
        tableHandles={!simple}
        emojiPicker={false}
        onChange={() => {
          pending.current = true
          clearTimeout(timer.current)
          timer.current = setTimeout(emit, EMIT_DELAY)
          markCover()
        }}
      >
        {!simple && <SuggestionMenuController<() => Promise<SlashItem[]>> triggerCharacter="/" getItems={getItems as never} suggestionMenuComponent={SlashMenu as never} onItemClick={(it: SlashItem) => it.onItemClick()} />}
        {!simple && <DocSideMenuController />}
        {/* только то, что умеет газета: тип блока, жирный, курсив, ссылка (без выравнивания и цвета) */}
        <FormattingToolbarController formattingToolbar={() => <Toolbar simple={simple} />} />
      </BlockNoteView>
    </div>
  )
}

function Toolbar({ simple }: { simple: boolean }) {
  const editor = useBlockNoteEditor()
  const blocks = useSelectedBlocks(editor) as { content?: unknown }[]
  // медиа, видео и разделитель — без панели текста (у медиа своя панель на самом блоке)
  if (!blocks.some(b => Array.isArray(b.content))) return null
  return (
    <FormattingToolbar>
      {!simple && <TypeMenu key="type" />}
      <BasicTextStyleButton basicTextStyle="bold" key="bold" />
      <BasicTextStyleButton basicTextStyle="italic" key="italic" />
      {!simple && <CreateLinkButton key="link" />}
    </FormattingToolbar>
  )
}
