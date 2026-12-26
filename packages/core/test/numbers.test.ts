import { expect, test, vi } from 'vitest'
import { formatAmount, formatFigures, formatNumber, formatPrice, formatPriceIn } from '../src/index.ts'

/** Spaces as they are typed: runtimes do not agree on which of them they write. */
const plain = (text: string) => text.replace(/\s/g, ' ')

test('a number has the marks of the locale, with the same apostrophe in every runtime', () => {
  expect(formatNumber(20_000, 'de-CH')).toBe('20’000')
  expect(formatNumber(20_000.5, 'fr-CH')).toBe('20’000,5')
  expect(formatNumber(20_000.5, 'de-DE')).toBe('20.000,5')
  expect(formatNumber(0.081, 'en-GB', { style: 'percent', maximumFractionDigits: 1 })).toBe('8.1%')
})

test('a price has the decimals that count, and the marks of an amount', () => {
  const digits = { least: 2, most: 6 }
  expect(formatPrice('0.75', 'de-CH', digits)).toBe('0.75')
  expect(formatPrice('0.75', 'fr-CH', digits)).toBe('0.75')
  expect(formatPrice('0.75', 'fr-FR', digits)).toBe('0,75')
  expect(formatPrice('0.7050', 'de-AT', digits)).toBe('0,705')
  expect(formatPrice('1', 'en-GB', digits)).toBe('1.00')
  expect(formatPrice('-1065', 'de-CH', digits)).toBe('-1’065.00')
})

test.each(['\u202f', "'", '’'])('thousands have a ’ in Switzerland where the runtime writes %j', (mark) => {
  const { formatToParts } = Intl.NumberFormat.prototype
  const runtime = vi.spyOn(Intl.NumberFormat.prototype, 'formatToParts').mockImplementation(function (
    this: Intl.NumberFormat,
    value,
  ) {
    const parts = formatToParts.call(this, value)
    return parts.map((part) => (part.type === 'group' ? { ...part, value: mark } : part))
  })
  expect(plain(formatAmount(4_688_004, 'CHF', 'fr-CH'))).toBe('46’880.04 CHF')
  expect(formatFigures(4_688_004, 'CHF', 'fr-CH')).toBe('46’880.04')
  expect(formatNumber(1_234_567, 'fr-CH')).toBe('1’234’567')
  expect(formatNumber(20_000, 'de-CH')).toBe('20’000')
  expect(formatNumber(20_000, 'en-CH')).toBe('20’000')
  // Elsewhere the mark is that of the runtime.
  expect(formatNumber(20_000, 'fr-FR')).toBe(`20${mark}000`)
  runtime.mockRestore()
})

test('a price with its currency has the marks of an amount, and the code where an amount has it', () => {
  const digits = { least: 0, most: 10 }
  expect(plain(formatPriceIn('0.8560', 'CHF', 'fr-CH', digits))).toBe('0.856 CHF')
  expect(plain(formatPriceIn('0.8560', 'CHF', 'de-CH', digits))).toBe('CHF 0.856')
  expect(plain(formatPriceIn('0.8560', 'EUR', 'de-DE', digits))).toBe('0,856 EUR')
  expect(plain(formatPriceIn('0.8560', 'EUR', 'de-AT', digits))).toBe('EUR 0,856')
  expect(plain(formatPriceIn('1', 'USD', 'en-GB', digits))).toBe('USD 1')
  expect(plain(formatPriceIn('0.75', 'CHF', 'it-CH', { least: 2, most: 4 }))).toBe('CHF 0.75')
  expect(plain(formatPriceIn('10000', 'IDR', 'fr-CH', { significant: 6 }))).toBe('10’000 IDR')
  expect(plain(formatPriceIn('0.53123456', 'CHF', 'en-CH', { significant: 6 }))).toBe('CHF 0.531235')
})
