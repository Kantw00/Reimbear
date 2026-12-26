import { expect, test } from 'vitest'
import { i18n } from './index.ts'
import { withNumbers } from './numbers.ts'

test('the numbers in a text are written as the locale writes them, and choose the plural', async () => {
  await i18n.changeLanguage('de')
  const swiss = withNumbers(i18n.t, 'de-CH')
  expect(swiss('expenses.home.lines.count', { count: 1200 })).toBe('1’200 Ausgaben')
  expect(swiss('expenses.home.lines.count', { count: 1 })).toBe('1 Ausgabe')
  expect(swiss('pagination.status', { page: 3, total: 1200 })).toContain('1’200')
  const german = withNumbers(i18n.t, 'de-DE')
  expect(german('expenses.home.lines.count', { count: 1200 })).toBe('1.200 Ausgaben')
})

test('a number that names something stays as it is, and so does a text', () => {
  const t = withNumbers(i18n.t, 'de-CH')
  expect(t('accounting.payment.prepared.title', { number: 1200 })).toBe('Payment 1200')
  expect(t('accounting.export.past.numbers', { first: 1200, last: 5200 })).toBe('1200 to 5200')
  expect(t('expenses.mileage.year.title', { year: 2026 })).toContain('2026')
  expect(t('common.documentTitle', { page: '1200' })).toContain('1200')
})

test('without a company the language alone decides', () => {
  expect(i18n.t('expenses.home.lines.count', { count: 1200 })).toBe('1,200 expenses')
})
