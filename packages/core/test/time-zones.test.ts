import { expect, test } from 'vitest'
import { COUNTRY_CODES, TIME_ZONES, todayIn } from '../src/index.ts'

test('the new year starts in Finland before it does in Portugal', () => {
  const now = new Date('2026-12-31T23:30:00Z')
  expect(todayIn('FI', now)).toBe('2027-01-01')
  expect(todayIn('PT', now)).toBe('2026-12-31')
})

test('the day follows summer time', () => {
  // Paris is one hour ahead of UTC in winter and two in summer.
  expect(todayIn('FR', new Date('2026-01-15T22:30:00Z'))).toBe('2026-01-15')
  expect(todayIn('FR', new Date('2026-07-15T22:30:00Z'))).toBe('2026-07-16')
})

test('a country with several zones uses that of its capital', () => {
  // At these times it is 23:30 the day before in the Canary Islands, and in the Azores.
  expect(todayIn('ES', new Date('2026-01-15T23:30:00Z'))).toBe('2026-01-16')
  expect(todayIn('PT', new Date('2026-01-16T00:30:00Z'))).toBe('2026-01-16')
})

test('every country has a zone that the runtime knows', () => {
  expect(Object.keys(TIME_ZONES).sort()).toEqual([...COUNTRY_CODES].sort())
  for (const country of COUNTRY_CODES) {
    expect(todayIn(country, new Date('2026-03-05T12:00:00Z')), country).toBe('2026-03-05')
  }
})

test('refuses a date that is not one', () => {
  expect(() => todayIn('CH', new Date('yesterday'))).toThrow(RangeError)
})
