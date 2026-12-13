import { useLazyMedia } from '@/lib/media'
import { cn } from '@/lib/utils'

// как в старом editor.js: видео-тег только для гифок и видеостикеров; у видео и кружочков в data — превью-картинка
const VIDEO = new Set(['gif', 'video_sticker'])

/** Медиа из чата по id: фото, видео / кружочки / гифки, анимированные стикеры (эмодзи) */
export function MediaView({ id, className }: { id: string; className?: string }) {
  const { ref, media } = useLazyMedia(id)
  return (
    <div ref={ref} title={media?.desc ?? undefined} className={cn('overflow-hidden', !media && 'min-h-24 rounded-lg bg-surface')}>
      {media?.kind === 'animated_sticker' ? (
        <span className="grid h-24 place-items-center text-4xl">{media.emoji || '🙂'}</span>
      ) : media?.data ? (
        VIDEO.has(media.kind) ? (
          <video src={media.data} autoPlay loop muted playsInline className={cn('block', className)} />
        ) : (
          <img src={media.data} alt={media.desc ?? ''} className={cn('block', className)} />
        )
      ) : null}
    </div>
  )
}
