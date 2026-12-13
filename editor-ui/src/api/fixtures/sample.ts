// Тестовые данные для мок-режима (editor-ui открыт в обычном браузере без Python).
// Вымышленный чат и выпуск — по структуре как data/<date>.newspaper.json и Api.messages().
import type { ChatMessage, Paper } from '../types'

const svg = (bg: string, label: string) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="${bg}"/>` +
      `<text x="320" y="210" font-family="sans-serif" font-size="40" fill="#ecece8" text-anchor="middle">${label}</text></svg>`,
  )

export const MEDIA: Record<string, { kind: string; data: string; desc: string }> = {
  ph_1: { kind: 'photo', data: svg('#3b4a5a', 'Фото: дощ'), desc: 'Вулиця під дощем' },
  ph_2: { kind: 'photo', data: svg('#5a3b3b', 'Фото: піца'), desc: 'Піца на столі' },
  ph_3: { kind: 'photo', data: svg('#3b5a45', 'Фото: кіт'), desc: 'Рудий кіт на підвіконні' },
}

const people = ['Олена Коваль', 'Андрій Мельник', 'Тарас Бондар', 'Ірина Шевчук', 'Максим Ткач']

const lines: [number, string, string | null][] = [
  [0, 'Доброго ранку, чат! Хто вже бачив, що коїться за вікном?', null],
  [1, 'Дощ стіною. Парасолька здалася на третій хвилині', 'ph_1'],
  [2, 'А я казав, що треба було брати дощовик', null],
  [3, 'Хто сьогодні замовляє піцу? Я вже голодна', null],
  [4, 'Я за! Тільки без ананасів, благаю', null],
  [3, 'Ананаси — це мистецтво, ти просто не готовий', null],
  [0, 'Піца приїхала, фото для історії', 'ph_2'],
  [1, 'Хто з’їв останній шматок? Зізнавайтесь', null],
  [2, 'Це був кіт. Я бачив', 'ph_3'],
  [4, 'Кіт заслуговує на звання героя дня', null],
  [3, 'Ставлю на те, що до вечора дощ скінчиться', null],
  [1, 'Прогноз каже — ні. Прогноз завжди каже «ні»', null],
  [0, 'Ввечері граємо? Збираємо паті на дев’яту', null],
  [2, 'Я буду, але тільки якщо ніхто не тягне мене в рейтинг', null],
  [4, 'Рейтинг — це шлях до просвітлення', null],
  [3, 'Ну все, я пішла працювати. Не сваріться без мене', null],
  [1, 'Без тебе ми тільки й робимо, що сваримося', null],
  [0, 'Слово дня — «злива». Хто вгадав?', null],
]

export const MESSAGES: ChatMessage[] = lines.map(([who, text, media], i) => ({
  id: 1000 + i,
  time: `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`,
  sender: people[who],
  text,
  media_id: media,
  kind: media ? MEDIA[media].kind : null,
  desc: media ? MEDIA[media].desc : null,
  replies: i % 3 === 0 ? 1 : 0,
  fwd: null,
  reply: i > 0 && i % 4 === 0 ? 1000 + i - 1 : null,
}))

export const PAPER: Paper = {
  date: '2026-12-05',
  newspaper_name: 'Вісник',
  model: 'mock',
  generated_at: '2026-12-05T23:50:00',
  stats: { total_messages: MESSAGES.length, participants: people.length },
  content: {
    tagline: 'Дощ, піца і кіт, який знає забагато',
    headline: {
      id: 'headline',
      slug: 'headline',
      rubric: 'Головне',
      title: 'Чат пережив зливу, але не пережив суперечку про ананаси',
      subtitle: 'Як погода і піца розділили редакцію',
      lead: 'Як погода і піца розділили редакцію',
      body:
        'Ранок почався з зливи: Андрій Мельник визнав, що парасолька «здалася на третій хвилині».\n\n' +
        'Далі обговорення перейшло до **піци**. Ірина Шевчук заявила: «Ананаси — це мистецтво, ти просто не готовий».',
      media_ids: ['ph_1'],
      cover_media_id: 'ph_1',
    },
    articles: [
      {
        id: 'article-1',
        slug: 'article-1',
        rubric: 'Скандали',
        title: 'Таємниця останнього шматка',
        lead: 'Підозра впала на кота',
        body: 'Тарас Бондар стверджує: «Це був кіт. Я бачив». Кіт від коментарів відмовився.',
        media_ids: ['ph_3', 'ph_2'],
        cover_media_id: 'ph_3',
      },
      {
        id: 'article-2',
        slug: 'article-2',
        rubric: 'Ігри',
        title: 'Паті на дев’яту',
        lead: '',
        body: 'Олена Коваль збирає команду на вечір. Умова Тараса — «ніхто не тягне в рейтинг».\n\n• Олена\n• Тарас\n• Максим\n\nГра | Час\nДота | 21:00\n\n«Ти бачив мого кота?»',
        // старий формат Editor.js — перевірка конвертера
        body_blocks: [
          { id: 'a1', type: 'paragraph', data: { text: 'Олена Коваль збирає команду на вечір. Умова Тараса — «ніхто не тягне в рейтинг».' } },
          { id: 'a2', type: 'list', data: { style: 'unordered', items: [{ content: 'Олена', items: [] }, { content: 'Тарас', items: [] }, { content: 'Максим', items: [] }] } },
          { id: 'a3', type: 'table', data: { withHeadings: true, content: [['Гра', 'Час'], ['Дота', '21:00']] } },
          { id: 'a4', type: 'quote', data: { text: 'Ти бачив мого кота?', caption: 'Ірина' } },
        ],
        media_ids: [],
        cover_media_id: null,
      },
    ],
    quotes: [
      { message_id: 1001, sender: people[1], time: '08:07', text: 'Дощ стіною. Парасолька здалася на третій хвилині' },
      { message_id: 1014, sender: people[4], time: '15:38', text: 'Рейтинг — це шлях до просвітлення' },
    ],
    short_news: ['Прогноз погоди вкотре сказав «ні».', 'Ірина пішла працювати — чат осиротів.'],
    hero_of_day: { sender: 'Тарас Бондар', title: 'Свідок року', reason: 'Першим помітив кота з піцою.' },
    jokes: ['— Чому кіт не їсть піцу з ананасами?\n— Бо він теж не готовий.'],
    dialogue: {
      topic: 'Ананаси на піці',
      time_range: '09:28 – 10:35',
      messages: [
        { sender: people[4], time: '09:28', text: 'Тільки без ананасів, благаю' },
        { sender: people[3], time: '10:35', text: 'Ананаси — це мистецтво, ти просто не готовий' },
      ],
    },
    custom_blocks: [{ type: 'announce', title: 'Вечірня гра', meta: 'сьогодні о 21:00', text: 'Збір у голосовому каналі.' }],
  },
  word: { word: 'злива', len: 5, hint: 'Погода сьогодні', why: 'Головна подія ранку', dictionary: ['дощик', 'мряка'] },
  layout: { order: ['main', 'overheard', 'more', 'stats', 'gallery', 'games'], hidden: ['jokes'] },
}

export const DATES = [
  { date: '2026-12-05', paper: true, chat: true },
  { date: '2026-12-04', paper: true, chat: true },
  { date: '2026-12-02', paper: false, chat: true },
  { date: '2026-11-19', paper: true, chat: true },
]
