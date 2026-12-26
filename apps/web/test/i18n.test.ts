import { expect, test } from 'vitest'
import de from '../src/i18n/de.json' with { type: 'json' }
import en from '../src/i18n/en.json' with { type: 'json' }
import fr from '../src/i18n/fr.json' with { type: 'json' }
import { detectLanguage } from '../src/i18n/index.ts'
import italian from '../src/i18n/it.json' with { type: 'json' }

type Messages = { [key: string]: string | Messages }

/** Every message of a catalogue, by its full key, in the order of the keys. */
function flatten(messages: Messages, prefix = ''): [key: string, text: string][] {
  return Object.entries(messages)
    .flatMap(([key, value]) =>
      typeof value === 'string' ? [[prefix + key, value] as [string, string]] : flatten(value, `${prefix}${key}.`),
    )
    .sort(([a], [b]) => (a < b ? -1 : 1))
}

function keys(messages: Messages): string[] {
  return flatten(messages).map(([key]) => key)
}

function placeholders(text: string): string[] {
  return (text.match(/\{\{[^}]+\}\}/g) ?? []).sort()
}

const translations = { fr, de, it: italian }

test('all languages have the same keys', () => {
  for (const messages of [fr, de, italian]) expect(keys(messages)).toEqual(keys(en))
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
