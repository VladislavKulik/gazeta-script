// Меню редактора в духе Miro Docs: компактное «/»-меню без россыпи заголовков и меню блока за ⋮⋮.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { SideMenuExtension } from '@blocknote/core/extensions'
import {
  AddBlockButton,
  DragHandleButton,
  SideMenu,
  SideMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useExtensionState,
  usePortalElement,
  useSelectedBlocks,
  type SideMenuProps,
  type SuggestionMenuProps,
} from '@blocknote/react'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Film,
  Heading2,
  Heading3,
  ImagePlus,
  List,
  ListOrdered,
  Minus,
  Quote,
  Repeat2,
  Table,
  Trash2,
  Type,
  ChevronDown,
} from 'lucide-react'
import { offset } from '@floating-ui/react'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { pickMessages } from '@/store/modals'

const mod = /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'

export interface SlashItem {
  title: string
  group: string
  icon: ReactNode
  badge?: string
  aliases?: string[]
  onItemClick: () => void
}

/** Типы текста — одинаковые для «/»-меню, «Перетворити на» и списка в панели форматирования */
export const TEXT_TYPES: { title: string; type: string; props?: Record<string, unknown>; icon: ReactNode; badge?: string; aliases: string[]; section: string }[] = [
  { title: 'Текст', type: 'paragraph', icon: <Type size={16} />, badge: `${mod}+Alt+0`, aliases: ['абзац', 'текст', 'paragraph', 'p'], section: 'Текст' },
  { title: 'Заголовок', type: 'heading', props: { level: 2 }, section: 'Текст', icon: <Heading2 size={16} />, badge: `${mod}+Alt+2`, aliases: ['заголовок', 'h2', 'heading'] },
  { title: 'Підзаголовок', type: 'heading', props: { level: 3 }, section: 'Текст', icon: <Heading3 size={16} />, badge: `${mod}+Alt+3`, aliases: ['підзаголовок', 'h3', 'subheading'] },
  { title: 'Маркований список', type: 'bulletListItem', icon: <List size={16} />, badge: `${mod}+Shift+8`, aliases: ['список', 'маркований', 'bullet', 'ul'], section: 'Список' },
  { title: 'Нумерований список', type: 'numberedListItem', icon: <ListOrdered size={16} />, badge: `${mod}+Shift+7`, aliases: ['нумерований', 'список', 'ordered', 'ol'], section: 'Список' },
  { title: 'Цитата', type: 'quote', icon: <Quote size={16} />, aliases: ['цитата', 'quote', 'blockquote'], section: 'Виділення' },
]

export function slashItems(editor: any, { allowMedia }: { allowMedia: boolean }): SlashItem[] {
  const put = (block: any) => insertOrUpdateBlockForSlashMenu(editor, block)
  const items: SlashItem[] = TEXT_TYPES.map(t => ({
    title: t.title,
    group: 'Текст',
    icon: t.icon,
    badge: t.badge,
    aliases: t.aliases,
    onItemClick: () => put({ type: t.type, props: t.props ?? {} }),
  }))
  items.push({ title: 'Роздільник', group: 'Текст', icon: <Minus size={16} />, aliases: ['роздільник', 'лінія', 'divider', 'hr', '---'], onItemClick: () => put({ type: 'divider' }) })
  if (allowMedia)
    items.push({
      title: 'Медіа з чату',
      group: 'Вставити',
      icon: <ImagePlus size={16} />,
      aliases: ['медіа', 'фото', 'відео', 'картинка', 'кружечок', 'media', 'image', 'photo'],
      onItemClick: () => {
        const b = put({ type: 'chatMedia', props: { media_id: '', caption: '' } })
        void pickMessages({ media: true, title: 'Оберіть медіа' }).then(ms => {
          const m = ms?.[0]
          if (m?.media_id && editor.getBlock(b.id)) editor.updateBlock(b, { props: { media_id: m.media_id } })
        })
      },
    })
  items.push(
    {
      title: 'Таблиця',
      group: 'Вставити',
      icon: <Table size={16} />,
      aliases: ['таблиця', 'table'],
      onItemClick: () =>
        put({ type: 'table', content: { type: 'tableContent', rows: [{ cells: ['', '', ''] }, { cells: ['', '', ''] }] } }),
    },
    { title: 'Відео за посиланням', group: 'Вставити', icon: <Film size={16} />, aliases: ['youtube', 'ютуб', 'відео', 'vimeo', 'embed', 'посилання'], onItemClick: () => put({ type: 'embed', props: { url: '', caption: '' } }) },
  )
  return items
}

/** Компактное «/»-меню: значок, название, сочетание клавиш; группы через разделитель */
export function SlashMenu({ items, selectedIndex, onItemClick }: SuggestionMenuProps<SlashItem>) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])
  return (
    <div
      ref={box}
      id="bn-suggestion-menu"
      role="listbox"
      className="slash-menu max-h-[360px] w-[300px] overflow-y-auto rounded-lg border border-line bg-surface p-1 text-sm text-fg shadow-xl"
    >
      {!items.length && <div className="px-3 py-2 text-fg-3">Нічого не знайдено</div>}
      {items.map((it, i) => (
        <div key={it.title}>
          {i > 0 && items[i - 1].group !== it.group && <div className="mx-2 my-1 h-px bg-line" />}
          <div
            role="option"
            id={`bn-suggestion-menu-item-${i}`}
            aria-selected={i === selectedIndex}
            onMouseDown={e => e.preventDefault()}
            onClick={() => onItemClick?.(it)}
            className={cn(
              'flex h-ctl cursor-default items-center gap-3 rounded-md px-2 [&_svg]:shrink-0 [&_svg]:text-fg-2',
              i === selectedIndex ? 'bg-hover' : 'hover:bg-hover',
            )}
          >
            {it.icon}
            <span className="flex-1 truncate">{it.title}</span>
            {it.badge && <span className="text-xs text-fg-3">{it.badge}</span>}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Меню за ⋮⋮: перетворити на…, дублювати, вище / нижче, видалити */
export function BlockMenu() {
  const C = useComponentsContext()!
  const editor = useBlockNoteEditor<any, any, any>()
  const block = useExtensionState(SideMenuExtension, { editor, selector: (s: any) => s?.block }) as any
  const portal = usePortalElement()
  if (!block) return null
  const isText = ['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'quote'].includes(block.type)
  const isTitle = block.type === 'heading' && block.props?.level === 1 && editor.document[0]?.id === block.id
  const doc = editor.document
  const idx = doc.findIndex((b: any) => b.id === block.id)
  const strip = (b: any): any => {
    const { id: _id, children, ...rest } = b
    return { ...rest, children: (children ?? []).map(strip) }
  }
  const Item = ({ icon, onClick, disabled, children, hint }: { icon: ReactNode; onClick?: () => void; disabled?: boolean; children: ReactNode; hint?: string }) => (
    <C.Generic.Menu.Item className="bn-menu-item block-menu-item" icon={icon} onClick={onClick} disabled={disabled}>
      <span className="flex w-full items-center justify-between gap-6">
        <span>{children}</span>
        {hint && <span className="text-xs text-fg-3">{hint}</span>}
      </span>
    </C.Generic.Menu.Item>
  )
  return (
    <C.Generic.Menu.Dropdown className="bn-menu-dropdown bn-drag-handle-menu block-menu">
      {isText && !isTitle && (
        <C.Generic.Menu.Root position="right-start" sub portalElement={portal}>
          <C.Generic.Menu.Trigger sub>
            <C.Generic.Menu.Item className="bn-menu-item block-menu-item" subTrigger icon={<Repeat2 size={16} />}>
              Перетворити на
            </C.Generic.Menu.Item>
          </C.Generic.Menu.Trigger>
          <C.Generic.Menu.Dropdown sub className="bn-menu-dropdown block-menu">
            {TEXT_TYPES.map(t => (
              <C.Generic.Menu.Item
                key={t.title}
                className="bn-menu-item block-menu-item"
                icon={<span className="[&_svg]:size-4">{t.icon}</span>}
                checked={block.type === t.type && (!t.props || block.props?.level === t.props.level)}
                onClick={() => editor.updateBlock(block, { type: t.type, props: t.props ?? {} })}
              >
                {t.title}
              </C.Generic.Menu.Item>
            ))}
          </C.Generic.Menu.Dropdown>
        </C.Generic.Menu.Root>
      )}
      {isText && !isTitle && <C.Generic.Menu.Divider />}
      <Item icon={<Copy size={16} />} hint={`${mod}+D`} disabled={isTitle} onClick={() => editor.insertBlocks([strip(block)], block, 'after')}>
        Дублювати
      </Item>
      <Item icon={<ArrowUp size={16} />} hint={`${mod}+Shift+↑`} disabled={idx <= (doc[0]?.type === 'heading' ? 1 : 0) || isTitle} onClick={() => editor.moveBlocksUp(block)}>
        Вище
      </Item>
      <Item icon={<ArrowDown size={16} />} hint={`${mod}+Shift+↓`} disabled={idx < 0 || idx >= doc.length - 1 || isTitle} onClick={() => editor.moveBlocksDown(block)}>
        Нижче
      </Item>
      <C.Generic.Menu.Divider />
      <Item icon={<Trash2 size={16} />} disabled={isTitle} onClick={() => editor.removeBlocks([block])}>
        Видалити
      </Item>
    </C.Generic.Menu.Dropdown>
  )
}

const isTitleBlock = (editor: any, b: any) => b?.type === 'heading' && b.props?.level === 1 && editor.document[0]?.id === b.id

/** Боковое меню: у заголовка статьи — только «+» (двигать, дублировать и удалять заголовок нельзя) */
export function DocSideMenu(props: SideMenuProps) {
  const editor = useBlockNoteEditor<any, any, any>()
  const block = useExtensionState(SideMenuExtension, { editor, selector: (s: any) => s?.block }) as any
  return (
    <SideMenu {...props}>
      <AddBlockButton />
      {!isTitleBlock(editor, block) && <DragHandleButton dragHandleMenu={BlockMenu} />}
    </SideMenu>
  )
}

const typeOf = (b: any) => TEXT_TYPES.find(t => t.type === b?.type && (!t.props || b?.props?.level === t.props.level))

/** Тип блока в панели выделения — как в Miro: список с разделами «Текст / Список / Виділення» и галочкой */
export function TypeMenu() {
  const C = useComponentsContext()!
  const editor = useBlockNoteEditor<any, any, any>()
  const portal = usePortalElement()
  const blocks = useSelectedBlocks(editor) as any[]
  const textBlocks = blocks.filter(b => TEXT_TYPES.some(t => t.type === b.type) || (b.type === 'heading' && b.props?.level === 1))
  if (!textBlocks.length) return null
  const cur = typeOf(textBlocks[0])
  const sections = [...new Set(TEXT_TYPES.map(t => t.section))]
  const setType = (t: (typeof TEXT_TYPES)[number]) => {
    textBlocks.forEach(b => {
      if (!isTitleBlock(editor, b)) editor.updateBlock(b, { type: t.type, props: t.props ?? {} })
    })
    editor.focus()
  }
  return (
    <C.Generic.Menu.Root portalElement={portal} position="bottom-start">
      <C.Generic.Menu.Trigger>
        <C.FormattingToolbar.Button className="bn-button type-trigger" mainTooltip="Тип блока" icon={<span className="[&_svg]:size-4">{cur?.icon ?? <Type size={16} />}</span>}>
          <span className="flex items-center gap-1">
            {cur?.title ?? (textBlocks[0].type === 'heading' ? 'Заголовок статті' : 'Текст')}
            <ChevronDown size={14} className="text-fg-3" />
          </span>
        </C.FormattingToolbar.Button>
      </C.Generic.Menu.Trigger>
      <C.Generic.Menu.Dropdown className="bn-menu-dropdown type-menu">
        {sections.map((sec, i) => (
          <div key={sec}>
            {i > 0 && <C.Generic.Menu.Divider />}
            <C.Generic.Menu.Label>{sec}</C.Generic.Menu.Label>
            {TEXT_TYPES.filter(t => t.section === sec).map(t => (
              <C.Generic.Menu.Item key={t.title} className="bn-menu-item block-menu-item" icon={<span className="[&_svg]:size-4">{t.icon}</span>} checked={cur === t} onClick={() => setType(t)}>
                {t.title}
              </C.Generic.Menu.Item>
            ))}
          </div>
        ))}
      </C.Generic.Menu.Dropdown>
    </C.Generic.Menu.Root>
  )
}

/** Сдвиг «+ ⋮⋮» по вертикали: BlockNote рассчитан на свои огромные заголовки (3em / 2em), у нас 22 / 15 px */
const sideOffset = (editor: any, b: any) => {
  if (!b) return 0
  if (b.type === 'heading') return editor.document[0]?.id === b.id ? 3 : 9
  if (b.type === 'table') return 15
  return 0
}

export function DocSideMenuController() {
  const editor = useBlockNoteEditor<any, any, any>()
  const block = useExtensionState(SideMenuExtension, { editor, selector: (s: any) => s?.block }) as any
  const off = sideOffset(editor, block)
  const opts = useMemo(() => ({ useFloatingOptions: { middleware: [offset({ crossAxis: off })] } }), [off])
  return <SideMenuController sideMenu={DocSideMenu} floatingUIOptions={opts as never} />
}
