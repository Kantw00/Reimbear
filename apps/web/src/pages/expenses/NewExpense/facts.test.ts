import type { ReadFacts } from '@reimbear/reading'
import { describe, expect, test } from 'vitest'
import { compareFact, EVERY_FACT, type FactField, factsAsked, factsFor, factsOfPolicy, noFacts } from './facts.ts'

type Policy = NonNullable<Parameters<typeof factsOfPolicy>[0]>

const amounts = { country: null, breakfast: null, lunch: 3000, dinner: 4500, day: null }
const flight = { level: null, days: 7, travelClass: null }
const none: Policy = {
  isSet: true,
  rules: {
    meals: { level: null, amounts: [amounts] },
    guests: { level: null, amount: null },
    hotels: { level: null },
    hotelBooking: { level: null, days: null },
    ...{ shortFlight: flight, longFlight: flight, longFlightFromKm: 3500, city: null },
    train: { level: 'inform', travelClass: 'second' },
    limits: [],
    receipt: { level: null, above: null },
    delay: { level: null, days: null },
    duplicate: { level: null },
    neverPaid: [],
    words: null,
  },
  nights: { elsewhere: 18_000, places: 2 },
  team: null,
}
const withRules = (rules: Partial<Policy['rules']>, more: Partial<Policy> = {}) =>
  factsOfPolicy({ ...none, ...more, rules: { ...none.rules, ...rules } })
const NONE = { meal: [], hotel: [], journey: [] }
const ofJourney = ['travelsBy', 'fromCity', 'toCity', 'bookedOn', 'departsOn']

describe('the facts that a policy goes by', () => {
  test('are none without a policy, and none where its rules are off or ask for nothing', () => {
    expect(factsOfPolicy(null)).toEqual(NONE)
    expect(withRules({ hotels: { level: 'warn' } }, { isSet: false })).toEqual(NONE)
    expect(withRules({})).toEqual(NONE)
    expect(
      withRules({ meals: { level: 'warn', amounts: [{ ...amounts, lunch: null, dinner: null, day: 8000 }] } }),
    ).toEqual(NONE)
    expect(withRules({ hotels: { level: 'warn' } }, { nights: { elsewhere: null, places: 0 } })).toEqual(NONE)
    expect(withRules({ longFlight: { level: 'warn', days: null, travelClass: 'economy' } })).toEqual(NONE)
  })

  test('are those of each rule that is on, also of one that informs', () => {
    expect(withRules({ meals: { level: 'inform', amounts: [amounts] } })).toEqual({ ...NONE, meal: ['meal'] })
    expect(withRules({ hotels: { level: 'block' } })).toEqual({ ...NONE, hotel: ['city', 'nights'] })
    expect(withRules({ longFlight: { ...flight, level: 'inform' } })).toEqual({ ...NONE, journey: ofJourney })
  })

  const exceptionOf = (subject: 'night' | 'guests' | 'dinner', country: string | null) => ({
    team: {
      ...{ id: 't', name: 'Sales' },
      exceptions: [
        {
          ...{ id: 'e', teamId: 't', city: null, cityId: null, categoryId: null, unit: null, travelClass: null },
          ...{ subject, country, amount: 30_000 },
        },
      ],
    },
  })

  test('are those of an amount that only the team has', () => {
    const nights = { nights: { elsewhere: null, places: 0 }, ...exceptionOf('night', null) }
    expect(withRules({ hotels: { level: 'warn' } }, nights).hotel).toEqual(['city', 'nights'])
  })

  test('are the city of a meal where a meal, a whole day or a guest has another amount elsewhere', () => {
    const mealsWith = (...lines: Partial<Policy['rules']['meals']['amounts'][number]>[]) =>
      withRules({ meals: { level: 'warn', amounts: lines.map((line) => ({ ...amounts, ...line })) } }).meal
    expect(mealsWith({})).toEqual(['meal'])
    expect(mealsWith({}, { country: 'PT' })).toEqual(['meal', 'city'])
    const ofDay = { lunch: null, dinner: null, day: 8000 }
    expect(mealsWith(ofDay, { ...ofDay, country: 'PT' })).toEqual(['city'])
    // A country without any amount is as if it was not there.
    expect(mealsWith({}, { ...ofDay, day: null, country: 'PT' })).toEqual(['meal'])
    const on = { level: 'warn' as const }
    const guests = { ...on, amount: 8000 }
    expect(withRules({ guests }, exceptionOf('guests', 'PT')).meal).toEqual(['city'])
    expect(withRules({ guests }, exceptionOf('guests', null)).meal).toEqual([])
    expect(withRules({}, exceptionOf('guests', 'PT')).meal).toEqual([])
    expect(withRules({ meals: { ...on, amounts: [amounts] } }, exceptionOf('dinner', 'PT')).meal).toEqual([
      'meal',
      'city',
    ])
  })
})

test('the facts of an expense go by the kind of its category', () => {
  const policy = { meal: ['meal', 'city'], hotel: ['city', 'nights'], journey: ['travelsBy'] } as const
  expect(factsFor(policy, 'meal')).toEqual(policy.meal)
  expect(factsFor(policy, 'entertainment')).toEqual(policy.meal)
  expect(factsFor(policy, 'hotel')).toEqual(policy.hotel)
  expect(factsFor(policy, 'train')).toEqual(policy.journey)
  expect(factsFor(policy, 'flight')).toEqual(policy.journey)
  for (const kind of ['parking', null]) expect(factsFor(policy, kind)).toEqual([])
})

test('the doubts to settle are those of the category, and those of a flight under any other one', () => {
  const asked = (kind: string | null, by: 'flight' | 'train' | null, was: 'flight' | 'train' = 'train') =>
    factsAsked(EVERY_FACT, { kind, travelsBy: by, read: { travelsBy: { value: was, certain: false } } })
  expect(asked('hotel', null)).toEqual(['city', 'nights'])
  expect(asked('train', 'train')).toEqual(ofJourney)
  expect(asked('parking', null)).toEqual([])
  // The server judges what is called a flight, and is told of one that no longer is.
  expect(asked('parking', 'flight')).toEqual(ofJourney)
  expect(asked('parking', 'train', 'flight')).toEqual(['travelsBy'])
  const flight = { kind: 'parking', travelsBy: 'flight' as const, read: {} }
  expect(factsAsked(factsOfPolicy(null), flight)).toEqual([])
})

describe('a fact beside what was read', () => {
  const facts: ReadFacts = {
    city: { value: { name: 'Zurich', id: 2657896 }, certain: true },
    toCity: { value: { name: 'Frankfurt', id: null }, certain: true },
    nights: { value: 3, certain: true },
  }
  const compared = (name: FactField, form: object, read: ReadFacts | undefined = facts) =>
    compareFact(name, { ...noFacts, ...form }, read)

  test('is the same, another one, or not there yet', () => {
    expect(compared('nights', { nights: 3 })).toBe('same')
    expect(compared('nights', { nights: 4 })).toBe('other')
    expect(compared('nights', {})).toBe('empty')
    expect(compared('city', { city: '' })).toBe('empty')
    // Nothing was read, and nothing is there. Then something is typed.
    expect(compared('departsOn', {})).toBe('same')
    expect(compared('departsOn', { departsOn: '2027-02-15' })).toBe('other')
  })

  test('is the same city in another language', () => {
    expect(compared('city', { city: 'Zurigo', cityId: 2657896 })).toBe('same')
    expect(compared('city', { city: 'Zurich', cityId: 1 })).toBe('other')
    expect(compared('toCity', { toCity: 'Frankfurt', toCityId: null })).toBe('same')
    expect(compared('toCity', { toCity: 'Frankfurt am Main', toCityId: 2925533 })).toBe('other')
  })

  test('says nothing where the receipt was read before there were policies', () => {
    expect(compareFact('nights', { ...noFacts, nights: 3 }, undefined)).toBe('same')
  })
})
