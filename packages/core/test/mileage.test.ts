import { describe, expect, test } from 'vitest'
import {
  ANY_COUNTRY_CODES,
  COUNTRY_CODES,
  hasUnknownSteps,
  type MileageRule,
  metresIn,
  mileageAmount,
  withSupplement,
} from '../src/index.ts'

// The scale of the 2026 tax return for a car of 5 fiscal horsepower. It is for the kilometres of 2025, and has not changed
// since:
// https://www.service-public.gouv.fr/particuliers/actualites/A14686
const FRENCH_CAR: MileageRule = {
  kind: 'scale',
  currency: 'EUR',
  bands: [
    { upToKm: 5_000, perKm: '0.636', plus: '0' },
    { upToKm: 20_000, perKm: '0.357', plus: '1395' },
    { upToKm: null, perKm: '0.427', plus: '0' },
  ],
}

// The rate for a private car since 2026, in the model expense rules of the Swiss tax administrations:
// https://www.estv.admin.ch/dam/de/sd-web/AVMEjJmvl5AD/dbst-form-lohna-spesenreglement-2026-de.pdf
const SWISS_CAR: MileageRule = { kind: 'rate', currency: 'CHF', perKm: '0.75' }

const km = (count: number) => count * 1_000

/** Pays the trips one after the other, and returns the total. */
function payYear(rule: MileageRule, trips: readonly number[]): number {
  let metresBefore = 0
  let paid = 0
  for (const metres of trips) {
    paid += mileageAmount(rule, { metres, metresBefore })
    metresBefore += metres
  }
  return paid
}

describe('mileageAmount with the French scale', () => {
  test.each([
    // The example of the official page: 4,000 km pay 2,544 euros.
    { kilometres: 4_000, amount: 254_400 },
    { kilometres: 5_000, amount: 318_000 },
    // 5,001 × 0.357 + 1,395 = 3,180.357
    { kilometres: 5_001, amount: 318_036 },
    { kilometres: 10_000, amount: 496_500 },
    { kilometres: 20_000, amount: 853_500 },
    // 20,001 × 0.427 = 8,540.427
    { kilometres: 20_001, amount: 854_043 },
    { kilometres: 25_000, amount: 1_067_500 },
  ])('a year of $kilometres km', ({ kilometres, amount }) => {
    expect(mileageAmount(FRENCH_CAR, { metres: km(kilometres), metresBefore: 0 })).toBe(amount)
  })

  test.each([
    // 3,215.70 for 5,100 km, less 3,116.40 for 4,900 km
    { before: 4_900, trip: 200, amount: 9_930 },
    // 8,582.70 for 20,100 km, less 8,499.30 for 19,900 km
    { before: 19_900, trip: 200, amount: 8_340 },
    // 8,967.00 for 21,000 km, less 2,544.00 for 4,000 km
    { before: 4_000, trip: 17_000, amount: 642_300 },
  ])('a trip of $trip km after $before km crosses a limit', ({ before, trip, amount }) => {
    expect(mileageAmount(FRENCH_CAR, { metres: km(trip), metresBefore: km(before) })).toBe(amount)
  })

  test('a year cut into a hundred trips adds up to the whole, in any order', () => {
    // 25,000 km in trips of uneven lengths, so that nearly every one has a fraction of a cent to round
    const trips = Array.from({ length: 99 }, (_, index) => 100_003 + index * 3_001)
    trips.push(km(25_000) - trips.reduce((sum, metres) => sum + metres, 0))
    expect(trips).toHaveLength(100)
    expect(Math.min(...trips)).toBeGreaterThan(0)
    expect(payYear(FRENCH_CAR, trips)).toBe(1_067_500)
    expect(payYear(FRENCH_CAR, trips.toReversed())).toBe(1_067_500)
  })
})

describe('mileageAmount with the Swiss rate', () => {
  test('pays every kilometre the same, whatever was driven before', () => {
    expect(mileageAmount(SWISS_CAR, { metres: km(10), metresBefore: 0 })).toBe(750)
    expect(mileageAmount(SWISS_CAR, { metres: km(10), metresBefore: km(30_000) })).toBe(750)
  })

  test('counts metres, and rounds half away from zero', () => {
    // 13.3 km × 0.75 = 9.975
    expect(mileageAmount(SWISS_CAR, { metres: 13_300, metresBefore: 0 })).toBe(998)
    expect(mileageAmount(SWISS_CAR, { metres: 13_300, metresBefore: 100 })).toBe(998)
  })

  test('a year of a hundred trips of whole kilometres adds up to the whole', () => {
    // 1 + 2 + … + 100 = 5,050 km, and 5,050 × 0.75 = 3,787.50
    const trips = Array.from({ length: 100 }, (_, index) => km(index + 1))
    const whole = mileageAmount(SWISS_CAR, { metres: km(5_050), metresBefore: 0 })
    expect(whole).toBe(378_750)
    expect(payYear(SWISS_CAR, trips)).toBe(whole)
  })
})

describe('mileageAmount with the Irish scale', () => {
  // A car of up to 1,200 cc. Revenue publishes a rate for each band, so what a band adds to the year can be negative:
  // 1,500 × (0.4180 − 0.7264) = −462.60.
  // https://www.revenue.ie/en/employing-people/employee-expenses/travel-and-subsistence/civil-service-rates.aspx
  const irishCar: MileageRule = {
    kind: 'scale',
    currency: 'EUR',
    bands: [
      { upToKm: 1_500, perKm: '0.4180', plus: '0' },
      { upToKm: 5_500, perKm: '0.7264', plus: '-462.60' },
      { upToKm: null, perKm: '0.3178', plus: '1784.70' },
    ],
  }

  test('takes a band that adds less than nothing', () => {
    // 1,500 × 0.4180 + 500 × 0.7264 = 627.00 + 363.20
    expect(mileageAmount(irishCar, { metres: km(2_000), metresBefore: 0 })).toBe(99_020)
    // 100 × 0.4180 + 100 × 0.7264 = 114.44
    expect(mileageAmount(irishCar, { metres: km(200), metresBefore: km(1_400) })).toBe(11_444)
  })

  test('keeps the sign with a supplement', () => {
    const more = withSupplement(irishCar, 20)
    expect(more.kind === 'scale' && more.bands[1]?.plus).toBe('-555.12')
    expect(mileageAmount(more, { metres: km(2_000), metresBefore: 0 })).toBe(118_824)
  })

  test('refuses a rate per kilometre below zero', () => {
    const rule: MileageRule = { kind: 'rate', currency: 'EUR', perKm: '-0.1' }
    expect(() => mileageAmount(rule, { metres: 1, metresBefore: 0 })).toThrow(RangeError)
  })
})

describe('mileageAmount with a rate by the mile', () => {
  // The standard mileage rate for business use from 1 January 2027, 76.5 cents a mile:
  // https://www.irs.gov/newsroom/irs-sets-an-increase-in-the-business-standard-mileage-rate-to-765-cents-per-mile-for-2027
  const IRS: MileageRule = { kind: 'rate', currency: 'USD', perMile: '0.765' }
  const miles = (hundredthsOfMile: number) => ({
    metres: metresIn(hundredthsOfMile),
    hundredthsOfMile,
    metresBefore: 0,
  })

  test('100 miles at USD 0.765 are exactly USD 76.50', () => {
    expect(mileageAmount(IRS, miles(10_000))).toBe(7_650)
  })

  test.each([
    // 12.34 × 0.765 = 9.4401
    { hundredths: 1_234, amount: 944 },
    // 0.1 × 0.765 = 0.0765
    { hundredths: 10, amount: 8 },
    // 30.2 × 0.765 = 23.103, and 30.25 × 0.765 = 23.14125
    { hundredths: 3_025, amount: 2_314 },
  ])('$hundredths hundredths of a mile', ({ hundredths, amount }) => {
    expect(mileageAmount(IRS, miles(hundredths))).toBe(amount)
    expect(mileageAmount(IRS, { ...miles(hundredths), metresBefore: 50_000_000 })).toBe(amount)
  })

  test('none of 2,000 distances is a cent wrong, as 248 would be by their metres', () => {
    // From 0.1 to 200.0 miles, at the rate from January to June 2026, 72.5 cents a mile:
    // https://www.irs.gov/tax-professionals/standard-mileage-rates
    const rule: MileageRule = { kind: 'rate', currency: 'USD', perMile: '0.725' }
    let wrong = 0
    let wrongByMetres = 0
    for (let tenths = 1; tenths <= 2_000; tenths += 1) {
      // A tenth of a mile pays 7.25 cents, which are 725 hundredths of a cent.
      const cents = Math.floor((tenths * 725 + 50) / 100)
      const trip = miles(tenths * 10)
      if (mileageAmount(rule, trip) !== cents) wrong += 1
      if (mileageAmount(rule, { ...trip, hundredthsOfMile: null }) !== cents) wrongByMetres += 1
    }
    expect({ wrong, wrongByMetres }).toEqual({ wrong: 0, wrongByMetres: 248 })
  })

  test('pays a trip that has no miles by its metres', () => {
    // 100 km / 1.609344 × 0.765 = 47.5349…
    expect(mileageAmount(IRS, { metres: 100_000, metresBefore: 0 })).toBe(4_753)
  })

  test('rounds to the decimals of the currency', () => {
    expect(mileageAmount({ ...IRS, currency: 'JPY', perMile: '25' }, miles(1_234))).toBe(309)
    expect(mileageAmount({ ...IRS, currency: 'KWD', perMile: '0.1' }, miles(1_234))).toBe(1_234)
  })

  test('can be paid a supplement, and refuses what is no rate or no distance', () => {
    expect(withSupplement(IRS, 20)).toEqual({ ...IRS, perMile: '0.918' })
    expect(() => mileageAmount({ ...IRS, perMile: '-0.1' }, miles(100))).toThrow(RangeError)
    expect(() => mileageAmount(IRS, { ...miles(100), hundredthsOfMile: 1.5 })).toThrow(RangeError)
    expect(() => mileageAmount(IRS, { ...miles(100), hundredthsOfMile: -1 })).toThrow(RangeError)
  })

  test('a rate by the kilometre and a scale pay a trip in miles by its metres', () => {
    // 160.934 km × 0.75 = 120.7005
    expect(mileageAmount(SWISS_CAR, miles(10_000))).toBe(12_070)
    expect(mileageAmount(FRENCH_CAR, miles(10_000))).toBe(
      mileageAmount(FRENCH_CAR, { metres: 160_934, metresBefore: 0 }),
    )
  })
})

describe('mileageAmount', () => {
  test('a trip of no length pays nothing, even when the first band adds a fixed amount', () => {
    const rule: MileageRule = { kind: 'scale', currency: 'EUR', bands: [{ upToKm: null, perKm: '0.1', plus: '50' }] }
    expect(mileageAmount(rule, { metres: 0, metresBefore: 0 })).toBe(0)
    expect(payYear(rule, [km(10), km(10)])).toBe(5_200)
  })

  test.each([
    { metres: 1.5, metresBefore: 0 },
    { metres: -1, metresBefore: 0 },
    { metres: 1, metresBefore: -1 },
    { metres: 1, metresBefore: 0.5 },
    { metres: Number.NaN, metresBefore: 0 },
  ])('refuses $metres m after $metresBefore m', (trip) => {
    expect(() => mileageAmount(FRENCH_CAR, trip)).toThrow(RangeError)
    expect(() => mileageAmount(SWISS_CAR, trip)).toThrow(RangeError)
  })

  test('refuses a rate that is not a decimal text', () => {
    expect(() => mileageAmount({ ...SWISS_CAR, perKm: '0,75' }, { metres: 1, metresBefore: 0 })).toThrow(RangeError)
  })

  test.each([
    ['no band', []],
    ['no last band without an end', [{ upToKm: 5_000, perKm: '0.636', plus: '0' }]],
    [
      'bands out of order',
      [
        { upToKm: 20_000, perKm: '0.357', plus: '1395' },
        { upToKm: 5_000, perKm: '0.636', plus: '0' },
        { upToKm: null, perKm: '0.427', plus: '0' },
      ],
    ],
    [
      'a band after the one without an end',
      [
        { upToKm: null, perKm: '0.427', plus: '0' },
        { upToKm: 5_000, perKm: '0.636', plus: '0' },
      ],
    ],
  ])('refuses a scale with %s', (_, bands) => {
    const rule: MileageRule = { kind: 'scale', currency: 'EUR', bands }
    expect(() => mileageAmount(rule, { metres: 1, metresBefore: 0 })).toThrow(RangeError)
  })
})

test('the countries with steps that we do not calculate are none of those that we have rules for', () => {
  expect(ANY_COUNTRY_CODES.filter(hasUnknownSteps)).toEqual(['CA', 'GB', 'IS', 'NZ'])
  expect(COUNTRY_CODES.filter(hasUnknownSteps)).toEqual([])
})

describe('withSupplement', () => {
  test('pays the French scale 20% more for an electric car', () => {
    const electric = withSupplement(FRENCH_CAR, 20)
    expect(electric).toEqual({
      kind: 'scale',
      currency: 'EUR',
      bands: [
        { upToKm: 5_000, perKm: '0.7632', plus: '0' },
        { upToKm: 20_000, perKm: '0.4284', plus: '1674' },
        { upToKm: null, perKm: '0.5124', plus: '0' },
      ],
    })
    // 2,544.00 × 1.2
    expect(mileageAmount(electric, { metres: km(4_000), metresBefore: 0 })).toBe(305_280)
  })

  test('keeps every decimal of a rate', () => {
    expect(withSupplement(SWISS_CAR, 20)).toEqual({ kind: 'rate', currency: 'CHF', perKm: '0.9' })
    expect(withSupplement(SWISS_CAR, 12.5)).toEqual({ kind: 'rate', currency: 'CHF', perKm: '0.84375' })
    expect(withSupplement(SWISS_CAR, 0)).toEqual(SWISS_CAR)
  })

  test('does not change the rule it is given', () => {
    const before = JSON.stringify(FRENCH_CAR)
    withSupplement(FRENCH_CAR, 20)
    expect(JSON.stringify(FRENCH_CAR)).toBe(before)
  })

  test.each([-20, Number.NaN, Number.POSITIVE_INFINITY])('refuses a supplement of %d', (percent) => {
    expect(() => withSupplement(SWISS_CAR, percent)).toThrow(RangeError)
  })
})
