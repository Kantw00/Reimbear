import { describe, expect, test } from 'vitest'
import { COUNTRY_CODES, type Country, localeOf } from '../src/index.ts'

describe('localeOf', () => {
  test.each<[string, Country, string]>([
    ['de', 'CH', 'de-CH'],
    ['de', 'AT', 'de-AT'],
    ['de', 'DE', 'de-DE'],
    ['fr', 'CH', 'fr-CH'],
    ['fr', 'BE', 'fr-BE'],
    ['fr', 'LU', 'fr-LU'],
    ['fr', 'FR', 'fr-FR'],
    ['it', 'CH', 'it-CH'],
    ['it', 'IT', 'it-IT'],
    ['en', 'CH', 'en-CH'],
    ['en', 'IE', 'en-GB'],
  ])('%s in %s is %s', (language, country, locale) => {
    expect(localeOf(language, country)).toBe(locale)
  })

  test('a language that is not at home in the country is written the usual way', () => {
    expect(localeOf('de', 'FR')).toBe('de-DE')
    expect(localeOf('fr', 'AT')).toBe('fr-FR')
    expect(localeOf('it', 'DE')).toBe('it-IT')
  })

  test('without a company, the language alone decides', () => {
    expect(['de', 'fr', 'it', 'en'].map((language) => localeOf(language, null))).toEqual([
      'de-DE',
      'fr-FR',
      'it-IT',
      'en-GB',
    ])
  })

  test('English is that of Europe, for every company and for a language that we do not have', () => {
    for (const country of COUNTRY_CODES) expect(localeOf('en', country)).toMatch(/^en-(GB|CH)$/)
    expect(localeOf('en-US', null)).toBe('en-GB')
  })
})
