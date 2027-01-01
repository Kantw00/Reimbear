import { describe, expect, test } from 'vitest'
import {
  type AmountSubject,
  amountFinding,
  amountFor,
  askTravelsBy,
  type Booking,
  bookingFinding,
  checkAmounts,
  checkBooking,
  classFor,
  flightLength,
  isInEurope,
  isSameCity,
  lastDayToBook,
  type Policy,
  type PolicyExpense,
  type PolicyPlace,
  policySubjectOf,
  straightLineKm,
} from '../src/index.ts'

const NOWHERE: PolicyPlace = { country: null, city: null, cityId: null }
const country = (code: string): PolicyPlace => ({ ...NOWHERE, country: code })
const city = (name: string, code: string, cityId: number | null = null): PolicyPlace => ({
  country: code,
  city: name,
  cityId,
})
const GENEVA = city('Geneva', 'CH', 2660646)
const NEW_YORK = city('New York', 'US', 5128581)

const amount = (subject: AmountSubject, francs: number, place: PolicyPlace = NOWHERE) => ({
  ...place,
  subject,
  amount: francs * 100,
})

/** The policy of an invented company in Geneva, in Swiss francs. */
const ACME: Policy = {
  meals: { level: 'warn' },
  guests: { level: 'warn' },
  hotels: { level: 'warn' },
  hotelBooking: { level: null, days: null },
  shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
  longFlight: { level: 'warn', days: 30, travelClass: 'premium-economy' },
  longFlightFromKm: 3_500,
  train: { level: 'inform', travelClass: 'second' },
  amounts: [
    ...[amount('breakfast', 20), amount('lunch', 30), amount('dinner', 45), amount('day', 80)],
    ...[amount('dinner', 35, country('PT')), amount('day', 55, country('PT'))],
    amount('guests', 80),
    ...[amount('night', 180), amount('night', 200, country('US')), amount('night', 230, GENEVA)],
    ...[amount('night', 320, NEW_YORK), amount('night', 220, city('Zürich', 'CH'))],
  ],
  limits: [
    { category: 'phone', unit: 'month', amount: 5_000, level: 'warn' },
    { category: 'training', unit: 'year', amount: 100_000, level: 'warn' },
    { category: 'taxi', unit: 'expense', amount: 5_000, level: 'block' },
    { category: 'outing', unit: 'person', amount: 4_000, level: 'inform' },
    { category: 'parking', unit: 'day', amount: 3_000, level: null },
  ],
  exceptions: [],
}
const MANAGEMENT: Policy = {
  ...ACME,
  exceptions: [
    amount('night', 380, NEW_YORK),
    amount('night', 300),
    { subject: 'long-flight', travelClass: 'business' },
    { subject: 'limit', category: 'taxi', unit: 'expense', amount: 9_000 },
  ],
}

const EXPENSE: PolicyExpense = {
  id: 'this',
  subject: null,
  category: null,
  spentOn: '2026-12-09',
  country: 'CH',
  companyAmount: null,
  ...{ meal: null, people: null, nights: null, city: null, cityId: null },
}
const dinner = (input: Partial<PolicyExpense> = {}): PolicyExpense => ({
  ...EXPENSE,
  ...{ subject: 'meal', category: 'meals', meal: 'dinner', people: 1 },
  ...input,
})
const hotel = (input: Partial<PolicyExpense> = {}): PolicyExpense => ({
  ...EXPENSE,
  ...{ subject: 'hotel', category: 'hotels', city: 'Zurich', nights: 1 },
  ...input,
})
/** The one answer of a policy that has one rule for the expense. */
function answer(expense: PolicyExpense, others: readonly PolicyExpense[] = [], policy = ACME) {
  const answers = checkAmounts(policy, expense, others)
  expect(answers).toHaveLength(1)
  return answers[0] as (typeof answers)[number]
}

describe('the amount that counts', () => {
  const night = (place: PolicyPlace, policy = ACME) => {
    const { amount, by, isOfTeam } = amountFor(policy, 'night', place) ?? {}
    return [amount, by, isOfTeam]
  }

  test('is that of the city, else that of the country, else that of everywhere', () => {
    expect(night(NEW_YORK)).toEqual([32_000, 'city', false])
    expect(night(city('Boston', 'US', 4930956))).toEqual([20_000, 'country', false])
    expect(night(city('Lisbon', 'PT'))).toEqual([18_000, 'everywhere', false])
    expect(night(NOWHERE)).toEqual([18_000, 'everywhere', false])
    expect(amountFor({ ...ACME, amounts: [] }, 'night', NEW_YORK)).toBeNull()
  })

  test('finds a city by its number in every language, and a typed one by its name and country', () => {
    expect(night(city('Genève', 'CH', 2660646))).toEqual([23_000, 'city', false])
    // Without a number, only the same name is the same city.
    expect(night(city('GENEVA ', 'CH'))).toEqual([23_000, 'city', false])
    expect(night(city('Genève', 'CH'))).toEqual([18_000, 'everywhere', false])
    expect(night(city('zurich', 'CH', 2657896))).toEqual([22_000, 'city', false])
    expect(night(city('Geneva', 'US'))).toEqual([20_000, 'country', false])
    // Two cities of one name.
    expect(isSameCity(city('Springfield', 'US', 1), city('Springfield', 'US', 2))).toBe(false)
    expect(isSameCity(city('-', 'US'), city('.', 'US'))).toBe(false)
  })

  test('is that of the team in place of the same general one, and of no other', () => {
    expect(night(NEW_YORK, MANAGEMENT)).toEqual([38_000, 'city', true])
    expect(night(city('Lisbon', 'PT'), MANAGEMENT)).toEqual([30_000, 'everywhere', true])
    expect(night(city('Zurich', 'CH'), MANAGEMENT)).toEqual([22_000, 'city', false])
    expect(classFor(MANAGEMENT, 'long')).toEqual({ travelClass: 'business', isOfTeam: true })
    expect(classFor(MANAGEMENT, 'short')).toEqual({ travelClass: 'economy', isOfTeam: false })
    expect(classFor({ ...ACME, longFlight: { level: null, days: null, travelClass: null } }, 'long')).toBeNull()
  })
})

describe('the amount of a team for a city', () => {
  const expense = hotel({ ...NEW_YORK, companyAmount: 35_000 })
  const withPlaces = (general: PolicyPlace, ofTeam: PolicyPlace): Policy => ({
    ...ACME,
    amounts: [amount('night', 180), amount('night', 320, general)],
    exceptions: [amount('night', 300), amount('night', 380, ofTeam)],
  })
  const typed = city('New York', 'US')

  test.each([
    ['typed beside a general one with a number', NEW_YORK, typed],
    ['with a number beside a general one that was typed', typed, NEW_YORK],
  ])('counts when it was %s', (_, general, ofTeam) => {
    const policy = withPlaces(general, ofTeam)
    expect(answer(expense, [], policy)).toMatchObject({ above: null, allowed: [{ limit: 38_000, isOfTeam: true }] })
    expect(answer({ ...expense, cityId: null }, [], policy).allowed).toMatchObject([{ limit: 38_000, by: 'city' }])
  })

  test('is that of its number before that of its name', () => {
    const [one, two] = [city('Springfield', 'US', 1), city('Springfield', 'US')]
    const exceptions = [amount('night', 100, two), amount('night', 200, one)]
    expect(amountFor({ ...ACME, exceptions }, 'night', one)).toMatchObject({ amount: 20_000, isOfTeam: true })
    // The team has one for another city of that name only.
    const other = { ...ACME, exceptions: [amount('night', 200, city('Springfield', 'US', 2))] }
    expect(amountFor(other, 'night', one)).toMatchObject({ amount: 20_000, by: 'country', isOfTeam: false })
  })
})

describe('a hotel', () => {
  test('may cost the amount of a night as many times as there are nights, and not a cent more', () => {
    // 3 x 220.00 = 660.00
    expect(answer(hotel({ nights: 3, companyAmount: 66_000 }))).toMatchObject({
      ...{ rule: 'hotels', level: 'warn', missing: [], above: null },
      allowed: [{ amount: 22_000, times: 3, limit: 66_000, unit: 'night', by: 'city' }],
    })
    expect(answer(hotel({ nights: 3, companyAmount: 66_001 })).above).toMatchObject({
      ...{ counted: 66_001, excess: 1, percent: 0 },
      parts: [{ id: 'this', amount: 66_001 }],
    })
    // 248.00 is 28.00 above 220.00, which is 12.7%.
    expect(answer(hotel({ companyAmount: 24_800 })).above).toMatchObject({ excess: 2_800, percent: 13 })
  })

  test('is above nothing before the city and the nights are known', () => {
    const none = { rule: 'hotels', level: 'warn', allowed: [], above: null }
    const dear = { companyAmount: 900_000 }
    expect(answer(hotel({ ...dear, city: null, nights: null }))).toEqual({ ...none, missing: ['city', 'nights'] })
    expect(answer(hotel({ ...dear, city: null }))).toEqual({ ...none, missing: ['city'] })
    expect(answer(hotel({ ...dear, nights: null }))).toEqual({ ...none, missing: ['nights'] })
  })

  test('in a town that shares its name with a city abroad has the more generous amount of the two', () => {
    const inAustria = city('Vienna', 'AT', 2761369)
    const expense = hotel({ ...city('Vienna', 'US'), alsoPossible: [inAustria], companyAmount: 20_001 })
    const withVienna = (francs: number, exceptions: Policy['exceptions'] = []) =>
      answer(expense, [], { ...ACME, exceptions, amounts: [...ACME.amounts, amount('night', francs, inAustria)] })
    // 200 in the United States.
    expect(withVienna(190)).toMatchObject({ allowed: [{ amount: 20_000, country: 'US' }], above: { excess: 1 } })
    expect(withVienna(210)).toMatchObject({ allowed: [{ amount: 21_000, country: 'AT', by: 'city' }], above: null })
    // The company entered an amount for the town itself.
    const ofTown = [amount('night', 150, city('Vienna', 'US'))]
    expect(withVienna(210, ofTown)).toMatchObject({ allowed: [{ amount: 15_000, country: 'US', by: 'city' }] })
  })

  test('in such a town is not checked when only one of the two has an amount', () => {
    const inAustria = city('Vienna', 'AT', 2761369)
    const expense = hotel({ ...city('Vienna', 'US'), alsoPossible: [inAustria], companyAmount: 900_000 })
    const answers = (place: PolicyPlace) => checkAmounts({ ...ACME, amounts: [amount('night', 200, place)] }, expense)
    const unsure = [{ rule: 'hotels', level: 'warn', missing: ['city'], allowed: [], above: null }]
    expect(answers(inAustria)).toEqual(unsure)
    expect(answers(country('US'))).toEqual(unsure)
    expect(answers(country('PT'))).toEqual([])
  })

  test('whose name can mean several places of one country has the most generous amount of them all', () => {
    const [main, oder] = [city('Frankfurt am Main', 'DE', 2925533), city('Frankfurt (Oder)', 'DE', 2925535)]
    const expense = hotel({ ...city('Frankfurt', 'DE'), alsoPossible: [main, oder], companyAmount: 20_000 })
    const limits = (...nights: [number, PolicyPlace][]) =>
      answer(expense, [], { ...ACME, amounts: nights.map((each) => amount('night', ...each)) }).allowed
    expect(limits([30, country('DE')], [250, main], [90, oder])).toMatchObject([{ amount: 25_000, by: 'city' }])
    expect(limits([30, country('DE')], [90, main], [250, oder])).toMatchObject([{ amount: 25_000, by: 'city' }])
    expect(limits([300, country('DE')], [90, main], [250, oder])).toMatchObject([{ amount: 30_000, by: 'country' }])
    // That the company has an amount for one of this very name says nothing of the other one.
    const portlands = [city('Portland', 'US', 4975802), city('Portland', 'US', 5746545)] as const
    const inPortland = hotel({ ...city('Portland', 'US'), alsoPossible: portlands, companyAmount: 20_000 })
    const amounts = [amount('night', 90, portlands[0]), amount('night', 250, portlands[1])]
    expect(answer(inPortland, [], { ...ACME, amounts }).allowed).toMatchObject([{ amount: 25_000 }])
  })

  test('is not judged by a rule that is off or has no amount', () => {
    expect(checkAmounts({ ...ACME, hotels: { level: null } }, hotel({ companyAmount: 900_000 }))).toEqual([])
    expect(checkAmounts({ ...ACME, amounts: [] }, hotel({ city: null }))).toEqual([])
  })
})

describe('a meal', () => {
  const breakfast = dinner({ id: 'breakfast', meal: 'breakfast', companyAmount: 1_700 })
  const lunch = dinner({ id: 'lunch', meal: 'lunch', companyAmount: 2_900 })

  test('has its own limit and that of the day, and the one that is exceeded by more is said', () => {
    // 17 + 29 + 43 = 89, which is 9 above 80, while 43 is below 45.
    expect(answer(dinner({ companyAmount: 4_300 }), [breakfast, lunch]).above).toEqual({
      allowed: expect.objectContaining({ unit: 'day', meal: null, limit: 8_000 }),
      parts: [
        { id: 'breakfast', spentOn: '2026-12-09', meal: 'breakfast', amount: 1_700 },
        { id: 'lunch', spentOn: '2026-12-09', meal: 'lunch', amount: 2_900 },
        { id: 'this', spentOn: '2026-12-09', meal: 'dinner', amount: 4_300 },
      ],
      ...{ counted: 8_900, excess: 900, percent: 11 },
    })
    // 60 is 15 above 45, and 17 + 60 = 77 is below 80.
    expect(answer(dinner({ companyAmount: 6_000 }), [breakfast]).above).toMatchObject({
      allowed: { unit: 'meal', meal: 'dinner' },
      ...{ excess: 1_500, percent: 33 },
    })
    // 50 is 5 above 45, and 35 + 50 is 5 above 80: the meal is said.
    expect(answer(dinner({ companyAmount: 5_000 }), [{ ...lunch, companyAmount: 3_500 }]).above).toMatchObject({
      allowed: { unit: 'meal' },
      excess: 500,
    })
    expect(answer(dinner({ companyAmount: 3_400 }), [breakfast, lunch])).toMatchObject({
      above: null,
      allowed: [{ unit: 'meal' }, { unit: 'day' }],
    })
  })

  test('says what was counted for each limit, also below it and before the expense has an amount', () => {
    expect(answer(dinner({ companyAmount: 3_000 }), [breakfast, lunch]).allowed).toMatchObject([
      { unit: 'meal', counted: 3_000, parts: [{ id: 'this' }] },
      { unit: 'day', counted: 7_600, parts: [{ id: 'breakfast' }, { id: 'lunch' }, { id: 'this' }] },
    ])
    expect(answer(dinner(), [breakfast, lunch])).toMatchObject({
      above: null,
      allowed: [
        { unit: 'meal', counted: 0, parts: [] },
        { unit: 'day', counted: 4_600, parts: [{ id: 'breakfast' }, { id: 'lunch' }] },
      ],
    })
  })

  test('adds up only the meals of that day that the person had alone', () => {
    const others = [
      { ...lunch, id: 'yesterday', spentOn: '2026-12-08' },
      { ...lunch, id: 'with-guests', people: 3 },
      { ...lunch, id: 'nobody-said', people: null },
      { ...lunch, id: 'taxi', subject: null },
      { ...lunch, id: 'no-amount', companyAmount: null },
      dinner({ companyAmount: 4_500 }),
    ]
    expect(answer(dinner({ companyAmount: 4_500 }), others).above).toBeNull()
  })

  test('abroad has the amounts of the country, and those of everywhere where the country has none', () => {
    const abroad = answer(dinner({ country: 'PT', companyAmount: 4_000 }))
    expect(abroad.above).toMatchObject({ excess: 500, allowed: { country: 'PT', by: 'country' } })
    expect(answer(dinner({ country: 'PT', meal: 'lunch' })).allowed).toMatchObject([
      { amount: 3_000, by: 'everywhere' },
      { amount: 5_500, by: 'country' },
    ])
  })

  test('with guests has a limit for each person, whichever meal it is', () => {
    const table = dinner({ meal: null, people: 4, companyAmount: 32_001 })
    expect(answer(table, [lunch])).toMatchObject({
      ...{ rule: 'guests', missing: [] },
      above: { allowed: { unit: 'person', times: 4, limit: 32_000 }, counted: 32_001, excess: 1 },
    })
    expect(checkAmounts({ ...ACME, guests: { level: null } }, table)).toEqual([])
  })

  test('is above nothing before it is known which one it is and for how many', () => {
    const dear = { companyAmount: 900_000 }
    expect(answer(dinner({ ...dear, meal: null, people: null }))).toMatchObject({
      ...{ rule: 'meals', missing: ['meal', 'people'], allowed: [], above: null },
    })
    expect(answer(dinner({ ...dear, people: null })).missing).toEqual(['people'])
    expect(answer(dinner({ ...dear, meal: null })).missing).toEqual(['meal'])
    const onlyGuests = { ...ACME, meals: { level: null } }
    expect(answer(dinner({ ...dear, meal: null, people: null }), [], onlyGuests)).toMatchObject({
      ...{ rule: 'guests', missing: ['people'] },
    })
    // Without the number of people, neither rule is checked: the one that is stricter says so too.
    const strictGuests = { ...ACME, guests: { level: 'block' } } as const
    const nobodySaid = dinner({ ...dear, meal: null, people: null })
    expect(checkAmounts(strictGuests, nobodySaid)).toMatchObject([
      { rule: 'meals', level: 'warn', missing: ['meal', 'people'] },
      { rule: 'guests', level: 'block', missing: ['people'], allowed: [], above: null },
    ])
    expect(checkAmounts({ ...strictGuests, meals: { level: 'inform' } }, nobodySaid)).toHaveLength(2)
    expect(answer(nobodySaid, [], { ...strictGuests, meals: { level: 'block' } })).toMatchObject({ rule: 'meals' })
    expect(answer(nobodySaid, [], { ...strictGuests, amounts: [amount('day', 80)] })).toMatchObject({ rule: 'meals' })
    // With an amount for the day alone, it does not matter which meal it was.
    const onlyDay = { ...ACME, amounts: [amount('day', 80)] }
    expect(answer(dinner({ meal: null, companyAmount: 8_100 }), [], onlyDay).above).toMatchObject({ excess: 100 })
  })
})

describe('a further limit', () => {
  const phone = (id: string, spentOn: string, companyAmount: number) => ({
    ...EXPENSE,
    ...{ id, category: 'phone', spentOn, companyAmount },
  })

  test('adds up what was spent in the category in that month or year', () => {
    const before = [
      phone('1', '2026-12-01', 3_000),
      phone('2', '2026-11-30', 9_000),
      { ...phone('3', '2026-12-02', 9_000), category: 'other' },
    ]
    expect(answer(phone('this', '2026-12-31', 2_000), before).above).toBeNull()
    expect(answer(phone('this', '2026-12-31', 2_500), before)).toMatchObject({
      ...{ rule: 'limit', level: 'warn' },
      above: { counted: 5_500, excess: 500, percent: 10, allowed: { unit: 'month' }, parts: [{ id: '1' }, {}] },
    })
    const course = { ...phone('this', '2026-12-31', 60_000), category: 'training' }
    expect(answer(course, [{ ...course, id: 'january', spentOn: '2026-01-01' }]).above).toMatchObject({
      excess: 20_000,
    })
    expect(answer(course, [{ ...course, id: 'last-year', spentOn: '2025-12-31' }]).above).toBeNull()
  })

  test('for one expense leaves the others out, and a team can have more', () => {
    const taxi = { ...phone('this', '2026-12-31', 6_000), category: 'taxi' }
    expect(answer(taxi, [{ ...taxi, id: 'other' }])).toMatchObject({ level: 'block', above: { excess: 1_000 } })
    expect(answer(taxi, [], MANAGEMENT)).toMatchObject({ above: null, allowed: [{ limit: 9_000, isOfTeam: true }] })
  })

  test('for a person needs their number, and one that is off says nothing', () => {
    const outing = { ...phone('this', '2026-12-31', 13_000), category: 'outing' }
    expect(answer(outing)).toMatchObject({ missing: ['people'], above: null })
    expect(answer({ ...outing, people: 3 }).above).toMatchObject({ excess: 1_000, allowed: { limit: 12_000 } })
    expect(checkAmounts(ACME, { ...outing, category: 'parking' })).toEqual([])
  })

  test('comes beside the rule of a meal, and an amount of zero has no percent', () => {
    const none = { category: 'meals', unit: 'expense', amount: 0, level: 'warn' } as const
    const answers = checkAmounts({ ...ACME, limits: [none] }, dinner({ companyAmount: 100 }))
    expect(answers.map(({ rule }) => rule)).toEqual(['meals', 'limit'])
    expect(answers[1]?.above).toMatchObject({ excess: 100, percent: null })
  })
})

test('the kind of a category says what an expense is for the policy', () => {
  const kinds = ['meal', 'entertainment', 'hotel', 'taxi', null]
  expect(kinds.map(policySubjectOf)).toEqual(['meal', 'meal', 'hotel', null, null])
})

describe('a flight', () => {
  // The distances are those of a study of the positions of the airports, in a straight line.
  const toNewYork = { distanceKm: 6_201, fromCountry: 'CH', toCountry: 'US' }
  const toLisbon = { distanceKm: 1_496, fromCountry: 'CH', toCountry: 'PT' }
  const unknown = { distanceKm: null, fromCountry: null, toCountry: null }

  test('is long above the distance, and never within Europe', () => {
    const between = (fromCountry: string | null, toCountry: string | null, distanceKm: number | null) =>
      flightLength(ACME, { fromCountry, toCountry, distanceKm })
    expect(between('CH', 'US', 6_201)).toBe('long')
    expect(between('CH', 'EG', 3_500)).toBe('short')
    expect(between('CH', 'EG', 3_501)).toBe('long')
    // Dublin to Larnaca, and Helsinki to Tenerife.
    expect(between('IE', 'CY', 3_720)).toBe('short')
    expect(between('FI', 'ES', 4_742)).toBe('short')
    // Paris to Réunion, which is France and not in Europe.
    expect(between('FR', 'RE', 9_340)).toBe('long')
    expect(between('CH', 'PT', null)).toBe('short')
    expect(between('CH', 'US', null)).toBeNull()
    expect(between(null, 'US', 1_000)).toBe('short')
    expect(between(null, 'US', 9_000)).toBeNull()
  })

  test('within Europe has both ends in one of its countries, and not in a region overseas', () => {
    const inside = ['DE', 'IS', 'LI', 'NO', 'CH', 'GB', 'MC', 'SM', 'VA', 'AD']
    const outside = ['RE', 'GP', 'MQ', 'GF', 'YT', 'NC', 'PF', 'GL', 'CW', 'TR', 'RU', 'US', 'fr', '']
    expect(inside.filter((code) => !isInEurope(code))).toEqual([])
    expect(outside.filter(isInEurope)).toEqual([])
  })

  test('is booked in time on the last day, also across the end of a year and in a leap year', () => {
    expect(lastDayToBook('2027-01-15', 30)).toBe('2026-12-16')
    expect(lastDayToBook('2028-03-01', 7)).toBe('2028-02-23')
    expect(() => lastDayToBook('2027-02-30', 7)).toThrow(RangeError)
  })

  const booked = (input: Partial<Booking>) =>
    checkBooking(ACME, { ...toNewYork, bookedOn: null, spentOn: null, departsOn: '2027-01-15', ...input })

  test('is late when the day of the booking says so', () => {
    expect(booked({ bookedOn: '2026-12-16' })).toEqual({
      ...{ level: 'warn', length: 'long', asked: 30, days: 30, lastDay: '2026-12-16', late: false, missing: [] },
    })
    expect(booked({ bookedOn: '2026-12-17' })).toMatchObject({ days: 29, late: true, missing: [] })
    expect(booked({ ...toLisbon, bookedOn: '2027-01-09' })).toMatchObject({
      ...{ level: 'inform', length: 'short', asked: 7, days: 6, lastDay: '2027-01-08', late: true },
    })
  })

  test('can be proved to be in time by the day of the expense, and never to be late', () => {
    expect(booked({ spentOn: '2026-12-10' })).toMatchObject({ days: 36, late: false, missing: [] })
    const asked = { days: null, late: false, missing: ['booking-day'] }
    expect(booked({ spentOn: '2026-12-31' })).toMatchObject(asked)
    // The invoice came after the flight, and nobody books then.
    expect(booked({ spentOn: '2027-01-20' })).toMatchObject(asked)
    expect(booked({ bookedOn: '2027-01-20' })).toMatchObject(asked)
    expect(booked({})).toMatchObject(asked)
  })

  test('is late when it was booked on the day of the expense and somebody said so', () => {
    const day = '2027-01-10'
    expect(booked({ spentOn: day })).toMatchObject({ late: false, days: null, missing: ['booking-day'] })
    expect(booked({ spentOn: day, bookedOn: day })).toMatchObject({ late: true, days: 5, missing: [] })
  })

  test('is asked where it goes only when that makes a difference', () => {
    expect(booked({ ...unknown, spentOn: '2026-12-10' })).toMatchObject({ length: null, late: false, missing: [] })
    expect(booked({ ...unknown, bookedOn: '2027-01-14' })).toMatchObject({
      ...{ length: null, asked: null, lastDay: null, late: false, missing: ['cities'] },
    })
    expect(booked({ departsOn: null, bookedOn: '2027-01-14' })).toMatchObject({ missing: ['departure'] })
    expect(booked({ ...unknown, departsOn: null })).toMatchObject({ missing: ['departure', 'cities'] })
  })

  test('warns before it is known whether it is long, as long as a rule that it can still break warns', () => {
    const level = (short: 'inform' | 'warn', long: 'inform' | 'warn', input: Partial<Booking>) => {
      const policy = {
        ...ACME,
        shortFlight: { ...ACME.shortFlight, level: short },
        longFlight: { ...ACME.longFlight, level: long },
      }
      const facts = { ...unknown, bookedOn: null, spentOn: null, departsOn: '2027-01-15', ...input }
      return checkBooking(policy, facts)?.level
    }
    // Two days before: late for a short flight, and for a long one.
    expect(level('warn', 'inform', { bookedOn: '2027-01-13' })).toBe('warn')
    expect(level('inform', 'warn', { bookedOn: '2027-01-13' })).toBe('warn')
    expect(level('warn', 'inform', { departsOn: null })).toBe('warn')
    expect(level('warn', 'inform', {})).toBe('warn')
    // Ten days before is early enough for a short flight, whose rule is the one that warns.
    expect(level('warn', 'inform', { bookedOn: '2027-01-05' })).toBe('inform')
    expect(level('warn', 'inform', { spentOn: '2027-01-05' })).toBe('inform')
    // Early enough for any: it was checked by the rule that warns too.
    expect(level('warn', 'inform', { bookedOn: '2026-12-01' })).toBe('warn')
  })

  test('is asked about first when nobody said whether the journey was one', () => {
    const off = { level: null, days: 7, travelClass: null }
    expect(askTravelsBy(ACME)).toMatchObject({ level: 'warn', late: false, missing: ['travels-by'] })
    expect(askTravelsBy({ ...ACME, longFlight: off })).toMatchObject({ level: 'inform' })
    expect(askTravelsBy({ ...ACME, shortFlight: off, longFlight: off })).toBeNull()
  })

  test('is not judged where no rule asks for days', () => {
    const off = { level: null, days: 7, travelClass: null }
    const flight = { ...toLisbon, bookedOn: '2027-01-14', spentOn: null, departsOn: '2027-01-15' }
    expect(checkBooking({ ...ACME, shortFlight: off }, flight)).toBeNull()
    expect(checkBooking({ ...ACME, shortFlight: { ...off, level: 'warn', days: null } }, flight)).toBeNull()
  })

  test('is measured in a straight line between two cities', () => {
    // The positions of the airports of Geneva and New York. Those of the cities differ by some kilometres.
    const geneva = { lat: 46.2381, lon: 6.10895 }
    expect(straightLineKm(geneva, { lat: 40.63993, lon: -73.77869 })).toBeCloseTo(6_201, -1)
    expect(straightLineKm(geneva, geneva)).toBe(0)
    // Half of the way around the earth: 6,371.009 x pi.
    expect(straightLineKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 })).toBe(20_015)
  })
})

describe('what is kept with an expense', () => {
  const about = { category: 'hotels', city: 'Zurich', currency: 'CHF' }

  test('names the city beside the rule and never in it', () => {
    const finding = amountFinding(answer(hotel({ nights: 2, companyAmount: 50_000 })), about)
    expect(finding).toEqual({
      ...{ kind: 'policy-amount', level: 'warn' },
      rule: {
        ...{ kind: 'policy-amount', rule: 'hotels', category: null, unit: 'night', meal: null, max: 22_000 },
        ...{ currency: 'CHF', by: 'city', country: 'CH', isOfTeam: false, level: 'warn' },
      },
      detail: {
        fields: [],
        policy: {
          ...{ city: 'Zurich', times: 2, limit: 44_000, counted: 50_000, excess: 6_000, percent: 14, others: 0 },
        },
      },
    })
    expect(JSON.stringify(finding?.rule)).not.toMatch(/z.rich/i)
  })

  test('is nothing within the limit, or when the rule only informs', () => {
    expect(amountFinding(answer(hotel({ companyAmount: 22_000 })), about)).toBeNull()
    const informs = { ...ACME, hotels: { level: 'inform' } } as const
    const above = answer(hotel({ companyAmount: 90_000 }), [], informs)
    expect(above.above).not.toBeNull()
    expect(amountFinding(above, about)).toBeNull()
  })

  test('of a late flight is the same, and only when it is certain', () => {
    const facts = { fromCity: 'Geneva', toCity: 'New York', distanceKm: 6_201, departsOn: '2027-01-15' }
    const late = (bookedOn: string | null, toCountry = 'US') => {
      const booking = { ...facts, bookedOn, spentOn: '2027-01-14', fromCountry: 'CH', toCountry }
      const checked = checkBooking(ACME, booking)
      return checked && bookingFinding(checked, booking, ACME)
    }
    expect(late('2027-01-10')).toEqual({
      ...{ kind: 'policy-booking', level: 'warn' },
      rule: { kind: 'policy-booking', flight: 'long', days: 30, longFromKm: 3_500, level: 'warn' },
      detail: {
        fields: [],
        policy: {
          ...{ from: 'Geneva', to: 'New York', distanceKm: 6_201, bookedOn: '2027-01-10' },
          ...{ departsOn: '2027-01-15', days: 5 },
        },
      },
    })
    expect(late(null)).toBeNull()
    // Short flights only inform.
    expect(late('2027-01-10', 'PT')).toBeNull()
  })
})
