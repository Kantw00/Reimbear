import { expect, test } from 'vitest'
import { COUNTRIES, COUNTRY_CODES, CURRENCIES, isCountry, isCountryCode } from '../src/index.ts'

test('version 1 covers the 27 countries of the European Union and Switzerland', () => {
  expect(COUNTRY_CODES).toHaveLength(28)
  expect(COUNTRY_CODES).toEqual(COUNTRY_CODES.toSorted())
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  expect(COUNTRY_CODES.map((code) => names.of(code))).toEqual([
    'Austria',
    'Belgium',
    'Bulgaria',
    'Switzerland',
    'Cyprus',
    'Czechia',
    'Germany',
    'Denmark',
    'Estonia',
    'Spain',
    'Finland',
    'France',
    'Greece',
    'Croatia',
    'Hungary',
    'Ireland',
    'Italy',
    'Lithuania',
    'Luxembourg',
    'Latvia',
    'Malta',
    'Netherlands',
    'Poland',
    'Portugal',
    'Romania',
    'Sweden',
    'Slovenia',
    'Slovakia',
  ])
})

test('twenty-one of them use the euro, and seven have a currency of their own', () => {
  expect(COUNTRY_CODES.filter((code) => COUNTRIES[code] === 'EUR')).toHaveLength(21)
  expect(CURRENCIES).toEqual(['CHF', 'CZK', 'DKK', 'EUR', 'HUF', 'PLN', 'RON', 'SEK'])
  expect(COUNTRIES.CH).toBe('CHF')
})

test.each(['ch', 'GB', '', 'toString', null, undefined, 756])('%j is not one of our countries', (value) => {
  expect(isCountry(value)).toBe(false)
})

test('the countries of the world are those of ISO 3166', () => {
  expect(['CH', 'GB', 'JP', 'TW', 'PS'].map(isCountryCode)).toEqual([true, true, true, true, true])
  expect(COUNTRY_CODES.every(isCountryCode)).toBe(true)
  // Codes that people write, or that `Intl` knows, without being countries of the standard.
  expect(['UK', 'EU', 'EL', 'XK', 'ZZ', 'ch', 'CHE', ''].filter(isCountryCode)).toEqual([])
})

test.each([null, undefined, 756, {}, ['CH'], new String('CH')])('%j is not the code of a country', (value) => {
  expect(isCountryCode(value)).toBe(false)
})

test('a value that passes is a text for the compiler too', () => {
  const value: unknown = JSON.parse('"JP"')
  expect(isCountryCode(value) && value.toLowerCase()).toBe('jp')
})
