// Лёгкий мок window.pywebview.api — чтобы editor-ui открывался в обычном браузере без Python.
// Данные живут в памяти вкладки; шаги конвеера имитируют журнал через window.EDITOR.
import schema from './fixtures/schema.json'
import { DATES, MEDIA, MESSAGES, PAPER } from './fixtures/sample'
import type { Backup, EditorApi, Paper, Schema, Step } from './types'

const clone = <T>(x: T): T => structuredClone(x)
const wait = (ms = 60) => new Promise(r => setTimeout(r, ms))

export function createMockApi(): EditorApi {
  const papers = new Map<string, Paper>()
  for (const d of DATES) if (d.paper) papers.set(d.date, { ...clone(PAPER), date: d.date })
  const backups = new Map<string, { b: Backup; paper: Paper }[]>()
  const stamp = () => new Date().toLocaleTimeString('uk-UA')

  return {
    async initial() {
      return null
    },
    async dates() {
      await wait()
      return DATES.map(d => ({ ...d, paper: papers.has(d.date) }))
    },
    async templates() {
      return [
        { id: '', name: 'Стандартний', desc: 'Основний шаблон (src/ або template.html)' },
        { id: 'tiktok.html', name: 'tiktok', desc: 'tiktok.html' },
      ]
    },
    async issue_info() {
      return { auto: 66, start: '2026-10-01' }
    },
    async schema() {
      return schema as Schema
    },
    async load(date) {
      await wait()
      const p = papers.get(date)
      return p ? clone(p) : null
    },
    async save(date, paper) {
      await wait(120)
      const prev = papers.get(date)
      if (prev && JSON.stringify(prev) === JSON.stringify(paper)) return { ok: true, same: true }
      if (prev) {
        const list = backups.get(date) ?? []
        const c = prev.content ?? {}
        list.unshift({
          b: { name: `${date}.newspaper.${Date.now()}.json`, time: stamp(), title: c.headline?.title ?? '—', articles: c.articles?.length ?? 0, kb: 12 },
          paper: clone(prev),
        })
        backups.set(date, list.slice(0, 20))
      }
      papers.set(date, clone(paper))
      return { ok: true }
    },
    async backups(date) {
      return (backups.get(date) ?? []).map(x => x.b)
    },
    async restore(date, name) {
      const v = (backups.get(date) ?? []).find(x => x.b.name === name)
      if (!v) return { error: 'Немає такої версії' }
      papers.set(date, clone(v.paper))
      return { ok: true }
    },
    async messages(date) {
      await wait()
      return DATES.find(d => d.date === date)?.chat ? clone(MESSAGES) : []
    },
    async new_issue(date) {
      if (papers.has(date)) return { ok: true }
      if (!DATES.find(d => d.date === date)?.chat) return { need_export: true }
      papers.set(date, {
        date,
        newspaper_name: 'Вісник',
        content: {
          tagline: '',
          headline: { id: 'headline', slug: 'headline', rubric: 'Головне', title: 'Заголовок', lead: '', body: '', media_ids: [] },
          articles: [],
          quotes: [],
          short_news: [],
          hero_of_day: { sender: '', title: '', reason: '' },
          jokes: [],
        },
      })
      return { ok: true }
    },
    async media_get(_date, mid) {
      await wait(150)
      return MEDIA[mid] ?? null
    },
    async preview() {
      return null
    },
    async open_paper() {
      return { error: 'Мок-режим: газету не зібрано (Python не підключено)' }
    },
    async run(step: Step, date: string) {
      const lines = [`[мок] ${step} ${date}: старт`, '[мок] обробка…', '[мок] готово']
      lines.forEach((l, i) => setTimeout(() => window.EDITOR?.log(l), 300 * (i + 1)))
      setTimeout(() => window.EDITOR?.done(step, 0), 300 * (lines.length + 1))
      return { ok: true }
    },
    async regen() {
      await wait(400)
      return { error: 'Мок-режим: модель недоступна' }
    },
    async regen_block() {
      await wait(400)
      return { error: 'Мок-режим: модель недоступна' }
    },
    async check(_date, paper) {
      await wait(100)
      const c = paper?.content ?? {}
      const out = []
      if (!c.tagline) out.push({ level: 'warn', block: 'issue', item: null, text: 'Немає підзаголовка випуску' })
      ;(c.articles ?? []).forEach((a, i) => {
        if (!(a.media_ids ?? []).length) out.push({ level: 'warn', block: 'news', item: i + 1, text: `«${a.title}»: немає ілюстрації` })
      })
      out.push({ level: 'info', block: 'quotes', item: null, text: 'Цитат у випуску: ' + ((c.quotes as unknown[]) ?? []).length })
      return out
    },
    async article_from() {
      await wait(400)
      return { error: 'Мок-режим: модель недоступна' }
    },
  }
}
