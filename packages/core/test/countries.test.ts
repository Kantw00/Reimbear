import { expect, test } from 'vitest'
import {
  ANY_COUNTRY_CODES,
  type AnyCountry,
  COUNTRIES,
  COUNTRY_CODES,
  type Country,
  CURRENCIES,
  CURRENCIES_IN_FORCE,
  currencyOf,
  distanceUnitOf,
  isAnyCountry,
  isCountry,
  isCountryCode,
  isCurrencyInForce,
  keepsTaxesAsPrinted,
  taxModeOf,
} from '../src/index.ts'

test('there are rules for the 27 countries of the European Union and Switzerland', () => {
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

test('a company can be in any country of ISO 3166, and in Kosovo', () => {
  expect(ANY_COUNTRY_CODES).toHaveLength(250)
  expect(new Set(ANY_COUNTRY_CODES).size).toBe(250)
  expect(ANY_COUNTRY_CODES).toEqual(ANY_COUNTRY_CODES.toSorted())
  expect(ANY_COUNTRY_CODES.filter((code) => !isCountryCode(code))).toEqual(['XK'])
  expect(ANY_COUNTRY_CODES.every(isAnyCountry)).toBe(true)
  expect(['UK', 'EU', 'EL', 'ZZ', 'us', 'USA', '', null, undefined].filter(isAnyCountry)).toEqual([])
})

test('the compiler takes no other country for one with rules', () => {
  const covered: Country = 'CH'
  const anywhere: AnyCountry = covered
  // @ts-expect-error There are no rules for it to be sure of.
  const back: Country = anywhere as AnyCountry
  expect(isCountry(back)).toBe(true)
  // @ts-expect-error A misspelt country is none.
  expect(isAnyCountry('UK' satisfies AnyCountry)).toBe(false)
})

test('a currency is proposed wherever there are shops, and it is one of today', () => {
  for (const country of COUNTRY_CODES) expect(currencyOf(country), country).toBe(COUNTRIES[country])
  expect(['US', 'JP', 'KE', 'KW', 'GB', 'XK'].map(currencyOf)).toEqual(['USD', 'JPY', 'KES', 'KWD', 'GBP', 'EUR'])
  expect(ANY_COUNTRY_CODES.filter((code) => currencyOf(code) === null)).toEqual(['AQ', 'BV', 'GS', 'HM', 'TF', 'UM'])
  const proposed = ANY_COUNTRY_CODES.map(currencyOf).filter((code) => code !== null)
  expect(proposed.filter((code) => !isCurrencyInForce(code))).toEqual([])
  expect(['ITL', 'HRK', 'XXX', 'usd', ''].filter(isCurrencyInForce)).toEqual([])
  expect(CURRENCIES_IN_FORCE).toEqual(CURRENCIES_IN_FORCE.filter(isCurrencyInForce).toSorted())
  // No country proposes these, and a company can keep its accounts in them.
  expect(CURRENCIES_IN_FORCE).toEqual(expect.arrayContaining([...new Set(proposed), 'SVC', 'VED', 'CHE', 'UYW']))
})

test('a company starts in miles where people drive in miles, and with its taxes as printed where we know none', () => {
  expect(ANY_COUNTRY_CODES.filter((code) => distanceUnitOf(code) === 'mile')).toEqual(['GB', 'LR', 'MM', 'US'])
  expect(ANY_COUNTRY_CODES.filter((code) => taxModeOf(code) === 'rates')).toEqual(COUNTRY_CODES)
})

test('the taxes of a purchase are kept as printed abroad, and at home where the company keeps them so', () => {
  const byRate = { country: 'JP', taxMode: 'rates' } as const
  expect([null, 'JP', 'CH'].map((country) => keepsTaxesAsPrinted(country, byRate))).toEqual([false, false, true])
  const printed = { country: 'US', taxMode: 'printed' } as const
  expect([null, 'US', 'CH'].map((country) => keepsTaxesAsPrinted(country, printed))).toEqual([true, true, true])
  // A server of version 1.0 does not say how: it has rates.
  expect(['CH', 'US'].map((country) => keepsTaxesAsPrinted(country, { country: 'CH' }))).toEqual([false, true])
})
