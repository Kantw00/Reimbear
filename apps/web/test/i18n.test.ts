import { expect, test } from 'vitest'
import openapi from '../../../packages/api-types/openapi.json' with { type: 'json' }
import { detectLanguage, i18n } from '../src/i18n/index.ts'
import { type Catalogue, catalogueOf } from './catalogues.ts'

const [en, fr, de, italian] = [catalogueOf('en'), catalogueOf('fr'), catalogueOf('de'), catalogueOf('it')]

/** Every message of a catalogue, by its full key, in the order of the keys. */
function flatten(messages: Catalogue, prefix = ''): [key: string, text: string][] {
  return Object.entries(messages)
    .flatMap(([key, value]) =>
      typeof value === 'string' ? [[prefix + key, value] as [string, string]] : flatten(value, `${prefix}${key}.`),
    )
    .sort(([a], [b]) => (a < b ? -1 : 1))
}

function keys(messages: Catalogue): string[] {
  return flatten(messages).map(([key]) => key)
}

/** Every code that a refusal of the API can hold: the values of each enum that describes a property named "code". */
function refusalCodesIn(schema: unknown, name?: string): string[] {
  if (typeof schema !== 'object' || schema === null) return []
  // Null stands for "no refusal" in the answers that give one result per item.
  const values = name === 'code' && 'enum' in schema ? (schema.enum as (string | null)[]) : []
  const codes = values.filter((value) => value !== null)
  return [...codes, ...Object.entries(schema).flatMap(([key, value]) => refusalCodesIn(value, key))]
}

function placeholders(text: string): string[] {
  return (text.match(/\{\{[^}]+\}\}/g) ?? []).sort()
}

const translations = { fr, de, it: italian }

/**
 * What a person does with a report or an expense is "to send" it, in every language. These are the words for "to submit"
 * in all their forms. In German the verb can stand in two parts, as in "reichen Sie sie ein"; the Italian "inoltre"
 * means "moreover".
 */
const SUBMITTING = {
  en: /submi(?:t|ss)/i,
  fr: /soumet|soumi[st]/i,
  de: /ein(?:zu)?(?:ge)?reich|(?<!\p{L})(?:reich|gereicht)\p{L}*(?!\p{L})[^.!?]*(?<!\p{L})ein(?=\s*(?:[.,:;!?]|und |oder |$))/iu,
  it: /inoltr(?!e(?!\p{L}))/iu,
}

test('all languages have the same keys', () => {
  for (const messages of [fr, de, italian]) expect(keys(messages)).toEqual(keys(en))
})

test('what was found has the same name for whoever spent, approves and reviews', () => {
  /** The names on the pages of a report, the approvals, the review and the first page. */
  const LISTS = ['reports.flags.', 'approvals.flags.', 'accounting.review.flags.', 'expenses.home.rules.']
  for (const messages of [en, fr, de, italian]) {
    const names = new Map<string, Set<string>>()
    for (const [key, text] of flatten(messages)) {
      const list = LISTS.find((prefix) => key.startsWith(prefix))
      // What a page says of a finding that it does not know.
      if (list === undefined || key.endsWith('.other')) continue
      const finding = key.slice(list.length)
      names.set(finding, (names.get(finding) ?? new Set()).add(text))
    }
    expect(names.size).toBeGreaterThan(15)
    expect([...names].filter(([, texts]) => texts.size > 1)).toEqual([])
  }
})

test('no message is empty', () => {
  for (const messages of [en, fr, de, italian]) {
    expect(flatten(messages).filter(([, text]) => text.trim() === '')).toEqual([])
  }
})

test('a message takes the same values in every language', () => {
  for (const messages of Object.values(translations)) {
    const translated = new Map(flatten(messages))
    for (const [key, text] of flatten(en)) {
      expect(placeholders(translated.get(key) ?? ''), key).toEqual(placeholders(text))
    }
  }
})

test('French, German and Italian use the formal address', () => {
  // A whole word, with letters such as "ê" counted as letters: "requêtes" does not hold "tes".
  const word = (words: string) => new RegExp(String.raw`(?<!\p{L})(?:${words})(?!\p{L})`, 'iu')
  const informal = {
    fr: word('tu|toi|ton|ta|tes'),
    de: word(String.raw`du|dich|dir|dein\p{L}*`),
    it: word('tu|tuo|tua|tuoi|tue|ti'),
  }
  for (const [language, messages] of Object.entries(translations)) {
    const pattern = informal[language as keyof typeof informal]
    expect(flatten(messages).filter(([, text]) => pattern.test(text))).toEqual([])
  }
})

test('German is written as in Switzerland, without ß', () => {
  expect(flatten(translations.de).filter(([, text]) => text.includes('ß'))).toEqual([])
})

test('a report or an expense is sent, and never submitted, in the four languages', () => {
  const languages = { en, ...translations }
  for (const language of ['en', 'fr', 'de', 'it'] as const) {
    expect(flatten(languages[language]).filter(([, text]) => SUBMITTING[language].test(text))).toEqual([])
  }
})

test.each([
  ['en', 'Correct it, then submit again.', 'The submission is late.'],
  ['fr', 'Vous pouvez la soumettre.', 'Elle a été soumise.'],
  [
    'de',
    'Er reicht Spesen ein und wartet.',
    'Bitte reichen Sie sie erneut ein.',
    'Sie wurde eingereicht.',
    'Zum Einreichen',
  ],
  ['it', 'La nota spese è stata inoltrata.', 'Può inoltrarla.'],
] as const)('the words for submitting are found (%s)', (language, ...texts) => {
  for (const text of texts) expect(text).toMatch(SUBMITTING[language])
})

test('other words that look like submitting are not taken for it', () => {
  expect('Die Zahlungsdatei erreicht das Konto nicht. Geben Sie ein anderes ein.').not.toMatch(SUBMITTING.de)
  expect('Inoltre serve un giustificativo.').not.toMatch(SUBMITTING.it)
})

test('the place where an expense waits has the name that it has on My expenses', () => {
  for (const { expenses } of [en, fr, de, italian]) {
    const { home, form } = expenses as Record<'home' | 'form', Record<string, Catalogue>>
    const { waiting, unsent } = home as Record<'waiting' | 'unsent', Catalogue>
    expect(form.toast?.waiting).toContain(waiting.title)
    expect(form.toast?.later).toContain(unsent.title)
  }
})

test('every refusal code of the API has a message in the four languages', () => {
  const codes = refusalCodesIn(openapi)
  expect(codes).toEqual(expect.arrayContaining(['SSO_REQUIRED', 'MEMBERSHIP_REMOVED', 'SAML_REFUSED']))
  // The three reasons of WEAK_PASSWORD have a message each, and so does a code that nobody foresaw.
  const needed = new Set([...codes, 'too-short', 'too-long', 'is-email', 'UNKNOWN'])
  for (const { errors, refusals } of [en, fr, de, italian]) {
    const messages = { ...(errors as Catalogue), ...(refusals as Catalogue) }
    expect([...needed].filter((code) => !Object.hasOwn(messages, code))).toEqual([])
  }
})

test('the texts of the component gallery are not in the catalogues that the app starts with', () => {
  expect(i18n.exists('common.loading')).toBe(true)
  expect(i18n.exists('gallery.title')).toBe(false)
})

test('the language is the remembered choice, then the first browser language we have, then English', () => {
  expect(detectLanguage('it', ['fr-CH', 'de'])).toBe('it')
  expect(detectLanguage(null, ['pt-BR', 'de-CH', 'fr'])).toBe('de')
  expect(detectLanguage(null, ['FR'])).toBe('fr')
  expect(detectLanguage(null, ['pt-BR'])).toBe('en')
  expect(detectLanguage(null, [])).toBe('en')
})

test('a remembered choice that is not one of our languages is ignored', () => {
  expect(detectLanguage('xx', ['it-IT'])).toBe('it')
  expect(detectLanguage('toString', [])).toBe('en')
})
