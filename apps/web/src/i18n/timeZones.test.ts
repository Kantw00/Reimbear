import type { TimeZone } from '@reimbear/core'
import { afterEach, expect, test, vi } from 'vitest'
import { deviceIs, withoutZonesOfCountries } from '../../test/device.ts'
import common from './locales/en/common.json' with { type: 'json' }
import { allTimeZones, cityOf, countryOfDevice, zoneOfDevice } from './timeZones.ts'

afterEach(() => vi.restoreAllMocks())

/** The country that is proposed where the device says both. */
function proposed(language: string, timeZone: string | undefined) {
  deviceIs(language, timeZone)
  return countryOfDevice(zoneOfDevice('en-GB'))
}

test.each([
  ['en-US', 'America/Los_Angeles', 'US'],
  // The language is that of the browser as it was installed, and the zone is where the device is.
  ['en-US', 'Africa/Nairobi', 'KE'],
  ['en-US', 'Asia/Tokyo', 'JP'],
  ['ja', 'Asia/Tokyo', 'JP'],
  ['en-US', 'Europe/Zurich', 'CH'],
  ['fr-CH', 'Europe/Zurich', 'CH'],
  ['de-LI', 'Europe/Vaduz', 'LI'],
])('a browser in %s and in the zone %s proposes %s', (language, timeZone, country) => {
  expect(proposed(language, timeZone)).toBe(country)
})

test('a zone that is of no country proposes none, and without any zone the language is asked', () => {
  expect(proposed('en-US', 'UTC')).toBeNull()
  expect(proposed('en-US', 'Etc/GMT+8')).toBeNull()
  for (const nothing of [undefined, 'Etc/Unknown']) {
    expect(proposed('fr-CH', nothing)).toBe('CH')
    expect(proposed('fr', nothing)).toBeNull()
  }
})

test('a browser that does not know the zones of a country proposes one of ours, or none, and never a wrong one', () => {
  withoutZonesOfCountries(() => {
    expect('getTimeZones' in Intl.Locale.prototype).toBe(false)
    expect(proposed('fr-CH', 'Europe/Zurich')).toBe('CH')
    expect(proposed('en-US', 'Europe/Paris')).toBe('FR')
    for (const zone of ['Africa/Nairobi', 'Asia/Tokyo', 'America/Los_Angeles']) {
      expect(proposed('en-US', zone), zone).toBeNull()
    }
    expect(proposed('ja', 'Asia/Tokyo')).toBeNull()
  })
  expect(proposed('ja', 'Asia/Tokyo')).toBe('JP')
})

test('a zone is found by its city, under the name of today', () => {
  expect(cityOf('America/Los_Angeles')).toEqual({ area: 'America', city: 'Los Angeles' })
  expect(cityOf('America/Argentina/Buenos_Aires')).toEqual({ area: 'America', city: 'Buenos Aires, Argentina' })
  expect(cityOf('Asia/Calcutta')).toEqual({ area: 'Asia', city: 'Kolkata' })
  for (const zone of ['UTC', 'Etc/GMT-14'] satisfies TimeZone[]) expect(cityOf(zone)).toBeNull()
  // Each has its name in the four languages. Without a city there is only UTC.
  const areas = new Set(allTimeZones().map((zone) => cityOf(zone)?.area ?? zone))
  expect([...areas].sort()).toEqual([...Object.keys(common.timeZone.areas), 'UTC'].sort())
})
