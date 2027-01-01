import { expect, test } from 'vitest'
import { writeRead } from './writeRead.ts'

/** Runtimes do not agree on which spaces they write. */
const plain = (text: string) => text.replace(/\s/g, ' ')

test('what was read is written as the page writes its own values', () => {
  expect(writeRead('amount', '1048.00', 'de-DE')).toBe('1.048,00')
  expect(writeRead('amount', '48.00', 'fr-CH')).toBe('48.00')
  expect(writeRead('spentOn', '2026-03-09', 'de-AT')).toBe('9. März 2026')
  expect(writeRead('country', 'AT', 'de-CH')).toBe('Österreich')
  expect(plain(writeRead('taxes', '2.6% 0.26, 8.1% 3.48', 'fr-FR'))).toBe('2,6 % 0,26, 8,1 % 3,48')
  expect(writeRead('taxes', '3.48', 'de-DE')).toBe('3,48')
  expect(plain(writeRead('distance', '120500', 'de-DE'))).toBe('120,5 km')
  // 209,215 metres are 130 miles, as they were typed.
  expect(writeRead('distance', '209215', 'en-GB', 'mile')).toBe('130 mi')
})

test('a name, or what does not read as its field should, stays as it came', () => {
  expect(writeRead('merchant', 'Bar 24.7', 'de-DE')).toBe('Bar 24.7')
  expect(writeRead('spentOn', 'yesterday', 'de-DE')).toBe('yesterday')
  expect(writeRead('country', 'nowhere', 'de-DE')).toBe('nowhere')
  expect(writeRead('taxes', '', 'de-DE')).toBe('')
})
