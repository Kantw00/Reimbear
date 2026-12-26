import { expect, test, vi } from 'vitest'
import { writeDay, writeDays } from './days.ts'

test('a day has the name of its month, in the order of the locale', () => {
  expect(writeDay('2026-12-26', 'en-GB')).toBe('26 December 2026')
  expect(writeDay('2026-12-26', 'en-CH')).toBe('26 December 2026')
  expect(writeDay('2026-12-26', 'de-DE')).toBe('26. Dezember 2026')
  expect(writeDay('2026-01-26', 'de-AT')).toBe('26. Jänner 2026')
  expect(writeDay('2026-12-26', 'fr-CH')).toBe('26 décembre 2026')
  expect(writeDay('2026-12-26', 'it-IT')).toBe('26 dicembre 2026')
})

test('its year can be left out while it is this one', () => {
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  expect(writeDay('2026-10-29', 'en-GB', { year: 'unless-this-one' })).toBe('29 October')
  expect(writeDay('2025-10-29', 'en-GB', { year: 'unless-this-one' })).toBe('29 October 2025')
  vi.useRealTimers()
})

test('a table has the short form', () => {
  expect(writeDay('2026-10-29', 'en-GB', { month: 'short' })).toBe('29 Oct 2026')
})

test('a moment is written with the day that it is in a time zone', () => {
  expect(writeDay('2026-12-31T23:30:00Z', 'en-GB', { timeZone: 'Europe/Zurich' })).toBe('1 January 2027')
  expect(writeDay('2026-12-31T23:30:00Z', 'en-GB', { timeZone: 'Atlantic/Azores' })).toBe('31 December 2026')
})

test.each([
  ['de-DE', '5.–9. September', '28. September – 3. Oktober 2026', '28. Dezember 2025 – 3. Januar 2026'],
  ['de-AT', '5.–9. September', '28. September – 3. Oktober 2026', '28. Dezember 2025 – 3. Jänner 2026'],
  ['de-CH', '5.–9. September', '28. September – 3. Oktober 2026', '28. Dezember 2025 – 3. Januar 2026'],
  ['en-GB', '5–9 September', '28 September – 3 October 2026', '28 December 2025 – 3 January 2026'],
  ['en-CH', '5–9 September', '28 September – 3 October 2026', '28 December 2025 – 3 January 2026'],
  ['fr-FR', '5–9 septembre', '28 septembre – 3 octobre 2026', '28 décembre 2025 – 3 janvier 2026'],
  ['fr-BE', '5–9 septembre', '28 septembre – 3 octobre 2026', '28 décembre 2025 – 3 janvier 2026'],
  ['fr-CH', '5–9 septembre', '28 septembre – 3 octobre 2026', '28 décembre 2025 – 3 janvier 2026'],
  ['fr-LU', '5–9 septembre', '28 septembre – 3 octobre 2026', '28 décembre 2025 – 3 janvier 2026'],
  ['it-IT', '5–9 settembre', '28 settembre – 3 ottobre 2026', '28 dicembre 2025 – 3 gennaio 2026'],
  ['it-CH', '5–9 settembre', '28 settembre – 3 ottobre 2026', '28 dicembre 2025 – 3 gennaio 2026'],
] as const)('several days in %s', (locale, inOneMonth, inTwoMonths, inTwoYears) => {
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  const unlessThisOne = { year: 'unless-this-one' } as const
  expect(writeDays('2026-09-05', '2026-09-09', locale, unlessThisOne)).toBe(inOneMonth)
  expect(writeDays('2026-09-05', '2026-09-09', locale)).toBe(`${inOneMonth} 2026`)
  expect(writeDays('2025-09-05', '2025-09-09', locale, unlessThisOne)).toBe(`${inOneMonth} 2025`)
  expect(writeDays('2026-09-28', '2026-10-03', locale)).toBe(inTwoMonths)
  expect(writeDays('2025-12-28', '2026-01-03', locale, unlessThisOne)).toBe(inTwoYears)
  expect(writeDays('2026-09-05', '2026-09-05', locale)).toBe(writeDay('2026-09-05', locale))
  vi.useRealTimers()
})
