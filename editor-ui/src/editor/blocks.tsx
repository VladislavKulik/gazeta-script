// Кастомные блоки BlockNote: chatMedia (фото / видео / кружочки из чата) и embed (YouTube и др.)
import { createReactBlockSpec } from '@blocknote/react'
import { ImagePlus, Link2, RefreshCw, Star, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { MediaView } from '@/components/common/MediaView'
import { pickMessages } from '@/store/modals'
import { useEditor } from '@/store/editor'
import { embedUrl } from './convert'

/** id сообщения, которое перетаскивают из чата */
export const MSG_MIME = 'application/x-msg'

export const createChatMedia = createReactBlockSpec(
  {
    type: 'chatMedia',
    propSchema: {
      media_id: { default: '' },
      caption: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const { media_id, caption } = block.props
      const [cap, setCap] = useState(caption)
      const [over, setOver] = useState(false)
      useEffect(() => setCap(caption), [caption])
      const setMedia = (id: string) => editor.updateBlock(block, { props: { media_id: id } })
      const pick = async () => {
        const [m] = (await pickMessages({ media: true, title: 'Оберіть медіа' })) ?? []
        if (m?.media_id) setMedia(m.media_id)
      }
      return (
        <div
          className="cm-block my-1 w-full"
          contentEditable={false}
          data-media={media_id || undefined}
          onDragOver={e => {
            if (e.dataTransfer.types.includes(MSG_MIME)) {
              e.preventDefault()
              e.stopPropagation()
              setOver(true)
            }
          }}
          onDragLeave={() => setOver(false)}
          onDrop={e => {
            const id = +e.dataTransfer.getData(MSG_MIME)
            if (!id) return
            e.preventDefault()
            e.stopPropagation()
            setOver(false)
            const m = useEditor.getState().msgMap.get(id)
            if (m?.media_id) setMedia(m.media_id)
          }}
        >
          {!media_id ? (
            <button
              type="button"
              onClick={pick}
              className={`flex h-row w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-fg-3 hover:bg-hover hover:text-fg ${over ? 'border-fg-2 bg-hover' : 'border-line'}`}
            >
              <ImagePlus className="size-4" /> Обрати фото / відео з чату (або перетягніть сюди)
            </button>
          ) : (
            <figure className={`group/cm relative m-0 ${over ? 'opacity-70' : ''}`}>
              <span className="cm-cover absolute top-2 left-2 z-10 hidden h-tag items-center rounded-sm bg-bg/85 px-2 text-xs text-fg">Обкладинка</span>
              {/* панель медиа (как в Miro при выделении картинки): по наведению и когда блок выделен */}
              <div className="cm-toolbar absolute top-2 right-2 z-10 flex items-center gap-1 rounded-lg border border-line bg-surface/95 p-1 opacity-0 shadow-lg transition-opacity group-hover/cm:opacity-100 focus-within:opacity-100">
                <ToolBtn icon={<RefreshCw size={14} />} label="Замінити" onClick={pick} />
                <ToolBtn
                  className="cm-make-cover"
                  icon={<Star size={14} />}
                  label="Зробити обкладинкою"
                  onClick={() => {
                    const first = (editor.document as { id: string; type: string; props?: { media_id?: string } }[]).find(
                      b => b.type === 'chatMedia' && b.props?.media_id,
                    )
                    if (!first || first.id === block.id) return
                    const props = { media_id, caption: cap }
                    editor.removeBlocks([block])
                    editor.insertBlocks([{ type: 'chatMedia', props }], first.id, 'before')
                  }}
                />
                <span className="mx-0.5 h-4 w-px bg-line" />
                <ToolBtn icon={<Trash2 size={14} />} label="Видалити" onClick={() => editor.removeBlocks([block])} />
              </div>
              <MediaView id={media_id} className="max-h-[360px] w-full rounded-lg bg-surface object-contain" />
              <input
                value={cap}
                placeholder="Підпис до медіа (необов’язково)…"
                aria-label="Підпис до медіа"
                onChange={e => {
                  setCap(e.target.value)
                  editor.updateBlock(block, { props: { caption: e.target.value } })
                }}
                onKeyDown={e => e.stopPropagation()}
                className="mt-1 h-ctl w-full bg-transparent text-sm text-fg-2 outline-none placeholder:text-fg-3"
              />
            </figure>
          )}
        </div>
      )
    },
  },
)

export const createEmbed = createReactBlockSpec(
  {
    type: 'embed',
    propSchema: {
      url: { default: '' },
      caption: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const [draft, setDraft] = useState('')
      const src = block.props.url ? embedUrl(block.props.url) : null
      if (!block.props.url)
        return (
          <form
            className="flex w-full items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2"
            contentEditable={false}
            onSubmit={e => {
              e.preventDefault()
              if (draft.trim()) editor.updateBlock(block, { props: { url: draft.trim() } })
            }}
          >
            <Link2 className="size-4 shrink-0 text-fg-3" />
            <input
              autoFocus
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => e.stopPropagation()}
              placeholder="Посилання на відео: YouTube, Vimeo, Coub… — Enter"
              className="h-ctl min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-3"
            />
          </form>
        )
      return (
        <div className="w-full" contentEditable={false}>
          {src ? (
            <iframe
              src={src}
              title="Вбудоване відео"
              className="aspect-video w-full rounded-lg border-0 bg-surface"
              allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <a href={block.props.url} target="_blank" rel="noreferrer" className="text-sm text-fg-2 underline">
              {block.props.url}
            </a>
          )}
        </div>
      )
    },
  },
)

function ToolBtn({ icon, label, onClick, className = '' }: { icon: React.ReactNode; label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={e => e.preventDefault()}
      onClick={onClick}
      className={`flex h-tag items-center gap-1 rounded-md px-2 text-xs text-fg-2 hover:bg-hover hover:text-fg [&_svg]:size-3.5 ${className}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}
