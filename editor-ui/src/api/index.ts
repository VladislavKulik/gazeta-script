// Доступ к Python: window.pywebview.api (editor.py, класс Api) или мок в обычном браузере.
import { createMockApi } from './mock'
import type { EditorApi } from './types'

export * from './types'

declare global {
  interface Window {
    pywebview?: { api: EditorApi }
    /** Python вызывает EDITOR.log(line) / EDITOR.done(step, rc); на закрытии окна — EDITOR.pending() */
    EDITOR?: {
      log: (line: string) => void
      done: (step: string, rc: number) => void
      pending: () => { date: string; paper: unknown } | null
      flush: () => Promise<boolean>
    }
  }
}

let api: EditorApi | null = null
let mock = false

/** Ждём мост pywebview. Гонка `pywebviewready`: сначала проверяем window.pywebview?.api,
 *  и только если его нет — подписываемся на событие. Без pywebview (обычный браузер) — мок. */
export function connectApi(timeoutMs = 1500): Promise<EditorApi> {
  if (api) return Promise.resolve(api)
  const ready = window.pywebview?.api
  if (ready) return Promise.resolve((api = ready))
  return new Promise(resolve => {
    let done = false
    const finish = (a: EditorApi, isMock: boolean) => {
      if (done) return
      done = true
      api = a
      mock = isMock
      resolve(a)
    }
    window.addEventListener(
      'pywebviewready',
      () => {
        if (window.pywebview?.api) finish(window.pywebview.api, false)
      },
      { once: true },
    )
    // Мок — только явно для браузера: `npm run dev` (без ?pywebview, который добавляет editor.py)
    // или ?mock в адресе. Собранный dist/ внутри pywebview мок не включает никогда —
    // иначе правки ушли бы в память вкладки вместо data/.
    const q = new URLSearchParams(location.search)
    const allowMock = q.has('mock') || (import.meta.env.DEV && !q.has('pywebview'))
    if (allowMock) {
      setTimeout(() => {
        if (window.pywebview?.api) finish(window.pywebview.api, false)
        else finish(createMockApi(), true)
      }, timeoutMs)
    }
  })
}

/** Текущий мост (после connectApi). */
export function getApi(): EditorApi {
  if (!api) throw new Error('API ще не підключено')
  return api
}

export const isMock = () => mock
