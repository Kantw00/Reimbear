import { expect, test } from 'vitest'
import { limitParts, writeAbout, writeLimit } from './limits.ts'

const plain = (text: string) => text.replaceAll(/[\u00a0\u202f]/g, ' ')

test.each([
  [16_000, 'CHF', 'de-CH', 'CHF 160'],
  [16_050, 'CHF', 'de-CH', 'CHF 160.50'],
  [120_000, 'CHF', 'fr-CH', '1’200 CHF'],
  [16_000, 'EUR', 'de-DE', '160 EUR'],
  [250_000_000, 'IDR', 'en-GB', 'IDR 2,500,000'],
  // Neither the yen nor the Tunisian dinar has two decimals.
  [18_000, 'JPY', 'en-GB', 'JPY 18,000'],
  [90_000, 'TND', 'en-GB', 'TND 90'],
  [90_500, 'TND', 'en-GB', 'TND 90.500'],
] as const)('the limit %i %s is written in %s as %s', (amount, currency, locale, written) => {
  expect(plain(writeLimit(amount, currency, locale))).toBe(written)
})

test('the figures come without the currency, and say on which side it stands', () => {
  expect(limitParts(16_000, 'CHF', 'en-CH')).toEqual({ figures: '160', currency: 'CHF', isCurrencyFirst: true })
  expect(limitParts(16_000, 'EUR', 'de-DE')).toEqual({ figures: '160', currency: 'EUR', isCurrencyFirst: false })
})

test('what was converted is rounded to whole units', () => {
  expect(plain(writeAbout(17_204, 'EUR', 'en-GB'))).toBe('EUR 172')
  expect(plain(writeAbout(28_750, 'JPY', 'en-GB'))).toBe('JPY 28,750')
  expect(plain(writeAbout(60_500, 'TND', 'en-GB'))).toBe('TND 61')
})
