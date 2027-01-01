import { expect, test } from 'vitest'
import { COUNTRY_CODES, isTimeZone, latestDay, TIME_ZONES, type TimeZone, timeZoneOf, todayIn } from '../src/index.ts'

test('the new year starts in Finland before it does in Portugal', () => {
  const now = new Date('2026-12-31T23:30:00Z')
  expect(todayIn(TIME_ZONES.FI, now)).toBe('2027-01-01')
  expect(todayIn(TIME_ZONES.PT, now)).toBe('2026-12-31')
})

test('the day follows summer time', () => {
  // Paris is one hour ahead of UTC in winter and two in summer.
  expect(todayIn(TIME_ZONES.FR, new Date('2026-01-15T22:30:00Z'))).toBe('2026-01-15')
  expect(todayIn(TIME_ZONES.FR, new Date('2026-07-15T22:30:00Z'))).toBe('2026-07-16')
})

test('a country with several zones uses that of its capital', () => {
  // At these times it is 23:30 the day before in the Canary Islands, and in the Azores.
  expect(todayIn(TIME_ZONES.ES, new Date('2026-01-15T23:30:00Z'))).toBe('2026-01-16')
  expect(todayIn(TIME_ZONES.PT, new Date('2026-01-16T00:30:00Z'))).toBe('2026-01-16')
})

test('every country has a zone that the runtime knows', () => {
  expect(Object.keys(TIME_ZONES).sort()).toEqual([...COUNTRY_CODES].sort())
  for (const country of COUNTRY_CODES) {
    expect(todayIn(TIME_ZONES[country], new Date('2026-03-05T12:00:00Z')), country).toBe('2026-03-05')
  }
})

test('refuses a date that is not one', () => {
  expect(() => todayIn(TIME_ZONES.CH, new Date('yesterday'))).toThrow(RangeError)
})

test('Los Angeles, Tokyo and Nairobi have their own day', () => {
  const now = new Date('2026-12-31T23:30:00Z')
  expect(todayIn('America/Los_Angeles', now)).toBe('2026-12-31')
  expect(todayIn('Asia/Tokyo', now)).toBe('2027-01-01')
  expect(todayIn('Africa/Nairobi', now)).toBe('2027-01-01')
  expect(todayIn('America/Los_Angeles', new Date('2027-01-01T07:59:00Z'))).toBe('2026-12-31')
  expect(todayIn('America/Los_Angeles', new Date('2027-01-01T08:00:00Z'))).toBe('2027-01-01')
})

test('the latest day on earth begins at 10:00 UTC, on the Line Islands', () => {
  expect(latestDay(new Date('2026-12-31T09:59:59Z'))).toBe('2026-12-31')
  expect(latestDay(new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-01')
  expect(latestDay(new Date('2026-12-31T10:00:00Z'))).toBe(
    todayIn('Pacific/Kiritimati', new Date('2026-12-31T10:00:00Z')),
  )
})

test.each([undefined, null, '', 'US', 'GB', 'EST', 'Mars/Olympus', '+05:30'])(
  'there is no day in the zone %j, instead of the one of the server',
  (zone) => {
    expect(() => todayIn(zone as TimeZone, new Date())).toThrow(RangeError)
    expect(isTimeZone(zone)).toBe(false)
  },
)

test('the compiler takes no country for a time zone', () => {
  // @ts-expect-error A country is not a time zone, although `Intl` knows a zone of this name.
  expect(() => todayIn('GB', new Date())).toThrow(RangeError)
})

test('every zone that the runtime lists is one', () => {
  expect(['UTC', ...Intl.supportedValuesOf('timeZone')].filter((zone) => !isTimeZone(zone))).toEqual([])
})

test('a company has its own zone, or else that of a country with rules', () => {
  expect(timeZoneOf({ country: 'ES', timeZone: 'Atlantic/Canary' })).toBe('Atlantic/Canary')
  expect(timeZoneOf({ country: 'ES', timeZone: null })).toBe('Europe/Madrid')
  expect(timeZoneOf({ country: 'US', timeZone: 'America/New_York' })).toBe('America/New_York')
  expect(() => timeZoneOf({ country: 'US', timeZone: null })).toThrow(RangeError)
})
