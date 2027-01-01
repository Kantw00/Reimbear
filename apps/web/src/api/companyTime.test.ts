import { expect, test } from 'vitest'
import { companyDay, zoneOf } from './companyTime.ts'

test('a company in Los Angeles has its own day at 23:00', () => {
  const company = { country: 'US', timeZone: 'America/Los_Angeles' }
  // 23:00 on 31 December there, and already the new year in Europe.
  expect(companyDay(company, new Date('2027-01-01T07:00:00Z'))).toBe('2026-12-31')
  expect(companyDay(company, new Date('2027-01-01T08:00:00Z'))).toBe('2027-01-01')
})

test('without a zone of its own, a company has that of the rules of its country, or none', () => {
  expect(zoneOf({ country: 'CH' })).toBe('Europe/Zurich')
  expect(() => zoneOf({ country: 'US' })).toThrow(RangeError)
})
