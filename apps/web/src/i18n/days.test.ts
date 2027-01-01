import type { RegionalLocale } from '@reimbear/core'
import { expect, test, vi } from 'vitest'
import { writeDay, writeDays, writeRateDay } from './days.ts'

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

// Not offered yet. In the first two the month comes first.
test.each([
  ['en-US', 'March 4–9', 'March 28 – April 3, 2027', 'December 28, 2026 – January 3, 2027', ', 2027'],
  ['en-CA', 'March 4–9', 'March 28 – April 3, 2027', 'December 28, 2026 – January 3, 2027', ', 2027'],
  ['en-IN', '4–9 March', '28 March – 3 April 2027', '28 December 2026 – 3 January 2027', ' 2027'],
  ['fr-CA', '4–9 mars', '28 mars – 3 avril 2027', '28 décembre 2026 – 3 janvier 2027', ' 2027'],
])('several days in %s', (name, inOneMonth, inTwoMonths, inTwoYears, year) => {
  vi.setSystemTime(new Date('2027-12-26T12:00:00Z'))
  const locale = name as RegionalLocale
  const unlessThisOne = { year: 'unless-this-one' } as const
  expect(writeDays('2027-03-04', '2027-03-09', locale)).toBe(`${inOneMonth}${year}`)
  expect(writeDays('2027-03-04', '2027-03-09', locale, unlessThisOne)).toBe(inOneMonth)
  expect(writeDays('2027-03-28', '2027-04-03', locale)).toBe(inTwoMonths)
  expect(writeDays('2026-12-28', '2027-01-03', locale, unlessThisOne)).toBe(inTwoYears)
  expect(writeDays('2027-03-04', '2027-03-04', locale)).toBe(writeDay('2027-03-04', locale))
  vi.useRealTimers()
})

test('an official rate has the day of the European Central Bank, or the month of the European Commission', () => {
  const rates = [
    { source: 'ecb', day: '2026-12-24' },
    { source: 'ec-monthly', day: '2026-12-01' },
  ]
  expect(rates.map((rate) => writeRateDay(rate, 'en-GB'))).toEqual(['24 December 2026', 'December 2026'])
  expect(rates.map((rate) => writeRateDay(rate, 'fr-CH'))).toEqual(['24 décembre 2026', 'décembre 2026'])
})
