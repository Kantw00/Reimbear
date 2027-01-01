import { describe, expect, test } from 'vitest'
import { formatDistance, hundredthsOfMileIn, inUnit, isSameDistance, metresIn, unitOf } from '../src/index.ts'

// An international mile is exactly 1,609.344 metres:
// https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors

describe('miles and metres', () => {
  test('are turned into one another with one rounding', () => {
    expect(metresIn(100)).toBe(1_609)
    expect(metresIn(10_000)).toBe(160_934)
    // 101.3 km / 1.609344 = 62.9449…
    expect(hundredthsOfMileIn(101_300)).toBe(6_294)
    // Both ways are 125.8898… miles, and not twice 62.94.
    expect(hundredthsOfMileIn(202_600)).toBe(12_589)
  })

  test('no distance in miles is lost by its metres', () => {
    for (let hundredths = 1; hundredths <= 100_000; hundredths += 1) {
      if (hundredthsOfMileIn(metresIn(hundredths)) !== hundredths) expect.fail(`${hundredths} hundredths of a mile`)
    }
    expect(hundredthsOfMileIn(metresIn(1_242_700))).toBe(1_242_700)
  })

  test.each([1.5, -1, Number.NaN])('refuse %d', (value) => {
    expect(() => metresIn(value)).toThrow(RangeError)
    expect(() => hundredthsOfMileIn(value)).toThrow(RangeError)
  })
})

test('a distance is of the unit that it was written down in', () => {
  expect(unitOf({ metres: 1_609, hundredthsOfMile: 100 })).toBe('mile')
  expect(unitOf({ metres: 1_609, hundredthsOfMile: null })).toBe('km')
  expect(unitOf({ metres: 1_609 })).toBe('km')
})

test('a distance that is turned into the other unit and back is what it was', () => {
  const typed = { metres: 100_000, hundredthsOfMile: null, way: 'there' }
  const inMiles = inUnit('mile', typed)
  expect(inMiles).toEqual({ metres: 100_000, hundredthsOfMile: 6_214, way: 'there' })
  expect(inUnit('km', inMiles)).toEqual(typed)
  const miles = { metres: metresIn(3_025), hundredthsOfMile: 3_025 }
  expect(inUnit('mile', miles)).toEqual(miles)
  expect(inUnit('mile', inUnit('km', miles))).toEqual(miles)
})

test('two distances are the same when they are written alike', () => {
  const typed = { metres: metresIn(6_294), hundredthsOfMile: 6_294 }
  // 62.94 miles are 101,292 metres, and what was measured is 101,300.
  expect(isSameDistance(typed, 101_300)).toBe(true)
  expect(isSameDistance({ metres: 101_292 }, 101_300)).toBe(false)
  expect(isSameDistance({ ...typed, hundredthsOfMile: 6_295 }, 101_300)).toBe(false)
})

describe('formatDistance', () => {
  test('writes the unit of the company in the language of the reader', () => {
    const typed = { metres: 48_682, hundredthsOfMile: 3_025 }
    expect(formatDistance(typed, 'mile', 'en-GB')).toBe('30.25 mi')
    expect(formatDistance(typed, 'mile', 'fr-FR')).toBe('30,25\u202fmi')
    expect(formatDistance({ metres: 48_500 }, 'km', 'de-DE')).toBe('48,5 km')
    expect(formatDistance({ metres: 12_345 }, 'km', 'en-GB')).toBe('12.345 km')
    expect(formatDistance({ metres: 1_250_000 }, 'km', 'en-CH')).toBe('1’250 km')
  })

  test('takes what was typed in miles, and calculates only what was not', () => {
    // 6,294 was typed, and the metres beside it alone would give 62.95.
    expect(formatDistance({ metres: 101_310, hundredthsOfMile: 6_294 }, 'mile', 'en-GB')).toBe('62.94 mi')
    expect(formatDistance({ metres: 101_300 }, 'mile', 'en-GB')).toBe('62.94 mi')
  })

  test('leaves the decimals of a flight out', () => {
    // 5,837.4 km / 1.609344 = 3,627.2 miles
    expect(formatDistance({ metres: 5_837_400 }, 'mile', 'en-GB', { decimals: 0 })).toBe('3,627 mi')
    expect(formatDistance({ metres: 5_837_400 }, 'km', 'en-GB', { decimals: 0 })).toBe('5,837 km')
  })
})
