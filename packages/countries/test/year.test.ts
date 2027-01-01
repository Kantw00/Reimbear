import { COUNTRY_CODES, type Country, type MileageRule, mileageAmount, withSupplement } from '@reimbear/core'
import { describe, expect, test } from 'vitest'
import { electricSupplementOn, mileageOn, rulesOf, type TripRule, tripOwed, yearAmount } from '../src/index.ts'

type Trip = { rule: TripRule; metres: number; day: number; amount: number }

const byDay = (one: Trip, other: Trip) => one.day - other.day
const sum = (trips: readonly Trip[]) => trips.reduce((total, { amount }) => total + amount, 0)

/** Whole numbers from 0 up to `below`, the same ones for the same seed: a failure can be run again. */
function random(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    // The generator of Lehmer, with the constants of Park and Miller.
    state = (state * 48_271) % 2_147_483_647
    return state % below
  }
}

/** The year of one vehicle: the trips that count, as they were paid. */
function newYear() {
  let counted: Trip[] = []
  return {
    counted: () => counted,
    /** Pays a trip that is sent now. Nothing else of the year moves. */
    send(rule: TripRule, metres: number, day: number): Trip {
      const trip = { rule, metres, day, amount: 0 }
      const { amount } = tripOwed({ year: [...counted, trip].sort(byDay), paid: sum(counted) })
      counted = [...counted, { ...trip, amount }].sort(byDay)
      return { ...trip, amount }
    },
    takeBack(index: number): Trip {
      const [gone] = counted.splice(index, 1)
      if (!gone) throw new Error('There is no such trip')
      return gone
    },
  }
}

/** Each scale of each country, from each of its days, for a car with an engine and, where it differs, an electric one. */
const scales = COUNTRY_CODES.flatMap((country) =>
  (rulesOf(country).mileage ?? []).flatMap(({ from }) =>
    (mileageOn(country, from) ?? [])
      .filter(({ rule }) => rule.kind === 'scale')
      .flatMap(({ id, rule, roundsUpKilometre }) => {
        const supplement = electricSupplementOn(country, from)
        const rules: [string, MileageRule][] = [[id, rule]]
        if (supplement !== null) rules.push([`${id}, electric`, withSupplement(rule, supplement)])
        return rules.map(([name, paid]) => ({ country, from, name, rule: { ...paid, roundsUpKilometre } }))
      }),
  ),
)

const scaleOf = (country: Country, id: string) => {
  const found = scales.findLast((scale) => scale.country === country && scale.name === id)
  if (!found) throw new Error(`${country} has no scale ${id}`)
  return found.rule
}
const km = (count: number) => count * 1_000

test('three countries have a scale', () => {
  expect([...new Set(scales.map(({ country }) => country))]).toEqual(['DK', 'FR', 'IE'])
})

describe('a year whose trips are sent, taken back and sent again in any order', () => {
  test.each(scales)('adds up to the scale after each trip: $country $name from $from', ({ rule }) => {
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed)
      const year = newYear()
      const gone: Trip[] = []
      for (let step = 0; step < 40; step++) {
        const before = year.counted().map(({ amount }) => amount)
        const what = next(10)
        if (what < 4 && before.length > 0) {
          gone.push(year.takeBack(next(before.length)))
          continue
        }
        const again = what < 7 ? gone.pop() : undefined
        const sent = again
          ? year.send(rule, again.metres, again.day)
          : // From a short way to a tour of Europe, to the metre.
            year.send(rule, 100 + next([5_000, 300_000, km(9_000)][next(3)] ?? 1), next(365))

        const trips = year.counted()
        const metres = trips.reduce((total, trip) => total + trip.metres, 0)
        const why = `seed ${seed}, step ${step}`
        expect(sum(trips), why).toBe(mileageAmount(rule, { metres, metresBefore: 0 }))
        expect(sum(trips), why).toBe(yearAmount(trips))
        // What was paid before stays as it was.
        const others = trips.map(({ amount }) => amount)
        others.splice(others.indexOf(sent.amount), 1)
        expect(others.sort(), why).toEqual(before.sort())
      }
    }
  })

  test('adds up too when the vehicle was on two lines of the scale', () => {
    const [small, large] = [scaleOf('FR', 'car-4-cv'), scaleOf('FR', 'car-7-cv-or-more')]
    for (let seed = 1; seed <= 100; seed++) {
      const next = random(seed)
      const year = newYear()
      for (let step = 0; step < 30; step++) {
        const count = year.counted().length
        if (next(3) === 0 && count > 0) {
          year.takeBack(next(count))
          continue
        }
        const day = next(365)
        year.send(day < 180 ? small : large, 100 + next(km(4_000)), day)
        expect(sum(year.counted()), `seed ${seed}, step ${step}`).toBe(yearAmount(year.counted()))
      }
    }
  })
})

describe('what a trip is owed', () => {
  // d x 0.636 up to 5,000 km, d x 0.357 + 1,395 up to 20,000 km.
  // https://www.service-public.gouv.fr/particuliers/actualites/A14686
  test('in France, after one of two trips of 4,000 km was taken back', () => {
    const rule = scaleOf('FR', 'car-5-cv')
    for (const [index, owed] of [
      // 4,251 for 8,000 km, less the 1,707 of the second trip, or the 2,544 of the first one.
      [0, 254_400],
      [1, 170_700],
    ] as const) {
      const year = newYear()
      year.send(rule, km(4_000), 1)
      year.send(rule, km(4_000), 2)
      year.takeBack(index)
      expect(year.send(rule, km(4_000), 3).amount).toBe(owed)
      expect(sum(year.counted())).toBe(425_100)
    }
  })

  // Up to 1,200 cc: 0.4180 up to 1,500 km, 0.7264 up to 5,500 km.
  // https://www.revenue.ie/en/employing-people/employee-expenses/travel-and-subsistence/civil-service-rates.aspx
  test('in Ireland, less than nothing when the others were paid by a better part of the scale', () => {
    const rule = scaleOf('IE', 'car-up-to-1200-cc')
    const year = newYear()
    expect(year.send(rule, km(1_500), 1).amount).toBe(62_700)
    // 4,000 x 0.7264
    expect(year.send(rule, km(4_000), 2).amount).toBe(290_560)
    year.takeBack(0)
    // 4,100 km are worth 1,500 x 0.4180 + 2,600 x 0.7264 = 2,515.64.
    expect(year.send(rule, km(100), 3).amount).toBe(251_564 - 290_560)
  })

  test('is its own amount where every kilometre pays the same', () => {
    const rule: TripRule = { kind: 'rate', currency: 'CHF', perKm: '0.75', roundsUpKilometre: false }
    const year = newYear()
    // 13.3 x 0.75 = 9.975
    for (const day of [1, 2, 3]) expect(year.send(rule, 13_300, day).amount).toBe(998)
    year.takeBack(1)
    expect(year.send(rule, 13_300, 4).amount).toBe(998)
  })

  test('is calculated from the miles of each trip where a mile is what pays', () => {
    const rule: TripRule = { kind: 'rate', currency: 'USD', perMile: '0.725', roundsUpKilometre: false }
    // 0.6 miles are 43.5 cents. Their 966 metres would be 43.518 of them, and 1.4 miles 101.5, or 101.498 by 2,253 metres.
    const short = { rule, metres: 966, hundredthsOfMile: 60 }
    const long = { rule, metres: 2_253, hundredthsOfMile: 140 }
    expect(yearAmount([short, long])).toBe(44 + 102)
    expect(tripOwed({ year: [short, long], paid: 44 })).toEqual({ scale: 146, amount: 102 })
    expect(yearAmount([{ ...long, hundredthsOfMile: null }])).toBe(101)
  })
})
