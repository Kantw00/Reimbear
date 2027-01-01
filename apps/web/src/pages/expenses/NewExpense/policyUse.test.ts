import { describe, expect, test } from 'vitest'
import { ACME_POLICY, EMPTY_POLICY, policyWith } from '../../../../test/acme-policy.ts'
import { type FormFacts, NO_FACTS } from './facts.ts'
import { countingPeople, EVERY_FACT, factsAsked, factsFor, factsOfPolicy, factsUnder } from './policyUse.ts'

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

  test('are all of them for a policy with everything in it, and the city of a meal only with an amount elsewhere', () => {
    expect(factsOfPolicy(ACME_POLICY)).toEqual({ ...EVERY_FACT, meal: ['meal'] })
    expect(factsOfPolicy(EMPTY_POLICY)).toEqual(NONE)
    const off = policyWith({}, { nights: { elsewhere: 18_000, places: 3 } })
    expect(factsOfPolicy(off)).toEqual(NONE)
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

const CATEGORIES = [
  { id: 'meals', kind: 'meal' },
  { id: 'clients', kind: 'entertainment' },
  { id: 'hotels', kind: 'hotel' },
  { id: 'gifts', kind: 'gift' },
  { id: 'other', kind: null },
]
const counted = (...args: Parameters<typeof policyWith>) => countingPeople(policyWith(...args), CATEGORIES)

describe('the categories where the people at the table are counted', () => {
  test('are none without a policy, or while it is not known, or where its rules are off', () => {
    for (const sheet of [null, { ...ACME_POLICY, isSet: false }, EMPTY_POLICY]) {
      expect(countingPeople(sheet, CATEGORIES)).toEqual(new Set())
    }
    expect(counted({ hotels: { level: 'warn' }, meals: { level: 'block', amounts: [] } })).toEqual(new Set())
  })

  test('are those for meals, also with a limit for the whole day alone', () => {
    expect(countingPeople(ACME_POLICY, CATEGORIES)).toEqual(new Set(['meals', 'clients']))
    const day = { country: null, breakfast: null, lunch: null, dinner: null, day: 8_000 }
    expect(counted({ meals: { level: 'inform', amounts: [day] } })).toEqual(new Set(['meals', 'clients']))
  })

  test('are the one alone that has a limit for each person', () => {
    const limit = { categoryId: 'gifts', unit: 'person', amount: 5_000, level: 'warn' } as const
    expect(counted({ limits: [limit] })).toEqual(new Set(['gifts']))
    expect(counted({ limits: [{ ...limit, unit: 'month' }] })).toEqual(new Set())
    expect(counted({ limits: [{ ...limit, level: null }] })).toEqual(new Set())
  })
})

const underAcme = (kind: string, form: FormFacts, aside: Partial<FormFacts>) =>
  factsUnder(kind, form, aside, factsOfPolicy(ACME_POLICY))

test('another category takes away what was said for the one before', () => {
  const nothing = { ...NO_FACTS }
  const under = (kind: string) => underAcme(kind, nothing, {}).facts
  expect(under('hotel')).toMatchObject({ meal: null, toCity: '', departsOn: null })
  expect(under('meal')).toMatchObject({ nights: null, city: '', cityId: null })
  expect(under('train')).toMatchObject({ meal: null, nights: null, city: '', cityId: null })
})

test('what was taken away comes back under a category of its kind, once', () => {
  const zurich = { nights: 1, city: 'Zurich', cityId: 7 }
  const meal = underAcme('meal', { ...NO_FACTS, ...zurich }, {})
  expect(meal.facts).toMatchObject({ nights: null, city: '', cityId: null })
  const taxi = underAcme('taxi', { ...NO_FACTS, meal: 'lunch' }, meal.aside)
  expect(taxi.facts).toMatchObject({ meal: null, city: '' })
  const hotel = underAcme('hotel', { ...NO_FACTS }, taxi.aside)
  expect(hotel.facts).toMatchObject({ ...zurich, meal: null })
  // Emptied by hand since, it is not put back.
  expect(underAcme('hotel', { ...NO_FACTS }, hotel.aside).facts).toMatchObject({ nights: null, city: '' })
  // What was typed meanwhile goes first.
  expect(underAcme('hotel', { ...NO_FACTS, city: 'Bern' }, taxi.aside).facts).not.toHaveProperty('city')
})

test('the city stays with a meal where the policy has another amount elsewhere', () => {
  const abroad = { ...EVERY_FACT, meal: ['meal', 'city'] } as const
  const porto = { city: 'Porto', cityId: 2735943 }
  const meal = factsUnder('meal', { ...NO_FACTS, ...porto, nights: 2 }, {}, abroad)
  expect(meal.facts).toMatchObject({ nights: null })
  expect(meal.facts).not.toHaveProperty('city')
  // Back under the hotel, its nights are there again beside the same city, and not beside another one.
  const back = (city: object) => factsUnder('hotel', { ...NO_FACTS, ...city }, meal.aside, abroad).facts
  expect(back(porto)).toMatchObject({ nights: 2 })
  expect(back({ city: 'Bern', cityId: null })).not.toHaveProperty('nights')
})
