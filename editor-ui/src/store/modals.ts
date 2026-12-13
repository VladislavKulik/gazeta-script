// Модальные окна, которые вызываются императивно и возвращают результат (как pickMessages в старом редакторе)
import { create } from 'zustand'
import type { ChatMessage, SchemaField } from '@/api'
import type { TreeBlock } from '@/lib/paper'

export interface PickOptions {
  title?: string
  media?: boolean
  multi?: boolean
  used?: Set<number>
  goLabel?: string
}

type Modal =
  | { kind: 'pick'; opts: PickOptions; resolve: (m: ChatMessage[] | null) => void }
  | { kind: 'articleFrom'; ids: number[] }
  | { kind: 'regen'; path: string; fields?: SchemaField[] }
  | { kind: 'blockRegen'; block: TreeBlock }
  | null

export const useModals = create<{ modal: Modal }>(() => ({ modal: null }))

export const closeModal = () => useModals.setState({ modal: null })

/** Окно выбора сообщений чата: поиск, «Фільтр» (медіа, автор), одно или несколько */
export const pickMessages = (opts: PickOptions) =>
  new Promise<ChatMessage[] | null>(resolve => useModals.setState({ modal: { kind: 'pick', opts, resolve } }))

export const openArticleFrom = (ids: number[]) => useModals.setState({ modal: { kind: 'articleFrom', ids: [...ids].sort((a, b) => a - b) } })
export const openRegen = (path: string, fields?: SchemaField[]) => useModals.setState({ modal: { kind: 'regen', path, fields } })
export const openBlockRegen = (block: TreeBlock) => useModals.setState({ modal: { kind: 'blockRegen', block } })
