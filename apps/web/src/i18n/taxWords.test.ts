import { expect, test } from 'vitest'
import { type Catalogue, catalogueOf } from '../../test/catalogues.ts'
import type { Language } from './index.ts'
import { replacedBy, withoutVat } from './taxWords.ts'

const LANGUAGES: Language[] = ['en', 'fr', 'de', 'it']
const textsOf = (messages: Catalogue): string[] =>
  Object.values(messages).flatMap((value) => (typeof value === 'string' ? [value] : textsOf(value)))

test.each(LANGUAGES)('no text names VAT where we have no rules (%s)', (language) => {
  const before = textsOf(catalogueOf(language))
  const after = textsOf(withoutVat(catalogueOf(language), language))
  const VAT = /\b(?:VAT|TVA|IVA|MWST|MwSt|Mehrwert\p{L}*)\b/u
  expect(before.filter((text) => VAT.test(text)).length).toBeGreaterThan(50)
  expect(after.filter((text) => VAT.test(text))).toEqual([])
  // Every other text stays, and so does every value.
  expect(after.filter((text, index) => text !== before[index]).length).toBe(
    before.filter((text) => VAT.test(text)).length,
  )
  const values = (text: string) => text.match(/\{\{[^}]+\}\}/g)
  expect(after.map(values)).toEqual(before.map(values))
})

test.each([
  ['en', 'VAT to check', 'Tax to check'],
  ['en', 'No VAT', 'No tax'],
  ['en', 'It is the rest. VAT of another country stays.', 'It is the rest. Tax of another country stays.'],
  ['fr', 'La TVA manque.', 'La taxe manque.'],
  ['fr', 'Taux de TVA', 'Taux de taxe'],
  ['de', 'MWST-Sätze', 'Steuersätze'],
  ['de', 'Die Mehrwertsteuer fehlt.', 'Die Steuer fehlt.'],
  ['de', 'Kein Mehrwertsteuersatz', 'Kein Steuersatz'],
  ['it', 'Aliquote IVA', 'Aliquote d’imposta'],
  ['it', 'Manca l’IVA', 'Manca l’imposta'],
  ['it', 'IVA di {{name}}', 'Imposta di {{name}}'],
] as const)('%s: %s', (language, text, expected) => {
  expect(withoutVat({ text }, language)).toEqual({ text: expected })
})

test.each(LANGUAGES)('each text that says something else there stands for one that is there (%s)', (language) => {
  const { noRules, ...usual } = catalogueOf(language)
  const keysOf = (messages: Catalogue, prefix = ''): string[] =>
    Object.entries(messages).flatMap(([key, value]) =>
      typeof value === 'string' ? [prefix + key] : keysOf(value, `${prefix}${key}.`),
    )
  const usualKeys = new Set(keysOf(usual))
  const keys = keysOf(noRules as Catalogue)
  expect(keys.length).toBeGreaterThan(5)
  expect(keys.filter((key) => !usualKeys.has(key))).toEqual([])
  expect(keysOf(replacedBy(usual, noRules as Catalogue)).sort()).toEqual([...usualKeys].sort())
})
