import { expect, test } from 'vitest'
import {
  type Context,
  countChanges,
  doubtsIn,
  draftOf,
  ELSEWHERE,
  limitId,
  mealGap,
  type NightGap,
  nightIn,
  rebased,
  sheetOf,
  twoIn,
  withAnswer,
  withLevel,
  withLimit,
  wrongIn,
} from './draft.ts'
import type { Rules } from './policyTypes.ts'

const SWISS: Context = { currency: 'CHF', country: 'CH', distanceUnit: 'km', locale: 'en-CH' }
const TAXI = { categoryId: 'taxi', unit: 'expense' } as const
const everywhere = { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_550, day: 8_000 }
const portugal = { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: 3_500, day: null }

const RULES: Rules = {
  meals: { level: 'warn', amounts: [everywhere, portugal] },
  guests: { level: 'warn', amount: 8_000 },
  hotels: { level: 'warn' },
  hotelBooking: { level: null, days: null },
  shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
  longFlight: { level: 'inform', days: 30, travelClass: null },
  longFlightFromKm: 3_500,
  city: { country: 'CH', city: 'Geneva', cityId: 2660646 },
  train: { level: null, travelClass: null },
  limits: [{ ...TAXI, amount: 100_000, level: 'block' }],
  receipt: { level: 'warn', above: 0 },
  delay: { level: 'warn', days: 90 },
  duplicate: { level: 'warn' },
  neverPaid: ['Fines', 'The minibar'],
  words: null,
}
const saved = draftOf(RULES, SWISS)
const typed = (gaps: Record<string, string>, more = {}) => ({ ...saved, gaps: { ...saved.gaps, ...gaps }, ...more })

test('what was read is written as people write it, and goes back as it was', () => {
  expect(saved.gaps).toMatchObject({
    ...{ [mealGap('everywhere', 'breakfast')]: '20', [mealGap('everywhere', 'dinner')]: '45.50' },
    ...{ [mealGap('PT', 'day')]: '', [limitId(TAXI)]: '1’000', longFrom: '3’500', receipt: '0' },
  })
  expect(sheetOf(saved, RULES, SWISS)).toEqual(RULES)
  expect(countChanges(saved, saved, SWISS)).toBe(0)
  expect(wrongIn(saved, SWISS, null)).toEqual({})
})

test('a distance is entered in miles where the company uses them, and stored in kilometres', () => {
  const american: Context = { currency: 'USD', country: 'US', distanceUnit: 'mile', locale: 'en-GB' }
  const draft = draftOf({ ...RULES, longFlightFromKm: 3_501 }, american)
  expect(draft.gaps.longFrom).toBe('2,175')
  const change = (longFrom: string) => ({ ...draft, gaps: { ...draft.gaps, longFrom } })
  const kmOf = (longFrom: string) =>
    sheetOf(change(longFrom), { ...RULES, longFlightFromKm: 3_501 }, american).longFlightFromKm
  // Untouched, it does not lose the kilometre that whole miles cannot say.
  expect(kmOf('2,175')).toBe(3_501)
  expect(kmOf('3,000')).toBe(4_828)
  expect(kmOf('12489')).toBe(20_099)
  for (const wrong of ['12490', '0', '', '3.5', '-1', '1e3']) {
    expect(wrongIn(change(wrong), american, null), wrong).toEqual({ longFrom: 'distance' })
  }
})

test('what the server would refuse is asked for on the sheet', () => {
  const wrong = (gaps: Record<string, string>, more = {}, night: NightGap = null) =>
    wrongIn(typed(gaps, more), SWISS, night)
  for (const days of ['0', '367', '7.5', 'soon']) expect(wrong({ shortFlight: days })).toEqual({ shortFlight: 'days' })
  // A rule that is off needs no number, but one that is none is not dropped without a word.
  expect(wrong({ hotelBooking: '' })).toEqual({})
  expect(wrong({ hotelBooking: 'x' })).toEqual({ hotelBooking: 'days' })
  expect(wrong({ delay: '' })).toEqual({ delay: 'days' })
  expect(wrong({ guests: '', receipt: 'ca. 20' })).toEqual({ guests: 'amount', receipt: 'amount' })
  const off = { levels: { ...saved.levels, [limitId(TAXI)]: 'off' } }
  expect(wrong({ [limitId(TAXI)]: '' }, off)).toEqual({ [limitId(TAXI)]: 'amount' })
  expect(wrong({}, {}, 'needed')).toEqual({ [ELSEWHERE]: 'amount' })
  // Another one counts already, and one that is emptied leaves it as it is.
  expect(wrong({}, {}, 'offered')).toEqual({})
  expect(wrong({ [ELSEWHERE]: 'x' }, {}, 'offered')).toEqual({ [ELSEWHERE]: 'amount' })
  // The sheet does not show it.
  expect(wrong({ [ELSEWHERE]: 'x' })).toEqual({})
  const none = { breakfast: '', lunch: '', dinner: '', day: '' }
  const gapsOf = (place: string) => Object.fromEntries(Object.entries(none).map(([m, v]) => [`meals.${place}.${m}`, v]))
  expect(wrong(gapsOf('PT'))).toEqual({ 'meals.PT.breakfast': 'country' })
  expect(wrong(gapsOf('everywhere'))).toEqual({})
  expect(wrong(gapsOf('everywhere'), { countries: [] })).toEqual({ 'meals.everywhere.breakfast': 'meals' })
  // A company can have a limit for the day alone.
  expect(wrong({ ...gapsOf('everywhere'), 'meals.everywhere.day': '80' }, { countries: [] })).toEqual({})
  expect(wrong({}, { neverPaid: 'x'.repeat(201) })).toEqual({ neverPaid: 'neverPaid' })
})

test('only what says something else is a change, and a line is one of them', () => {
  const count = (draft: typeof saved) => countChanges(draft, saved, SWISS)
  expect(count(typed({ guests: '80.00', [limitId(TAXI)]: '1000' }))).toBe(0)
  expect(count(typed({ guests: '90' }))).toBe(1)
  const japan = { 'meals.JP.breakfast': '5', 'meals.JP.day': '60' }
  expect(count(typed(japan, { countries: ['PT', 'JP'] }))).toBe(1)
  // It came and went again.
  expect(count(typed(japan))).toBe(0)
  // The amount for everywhere else is no part of the saved sheet, and is counted by itself.
  expect(count(typed({ [ELSEWHERE]: '150' }))).toBe(0)
  expect(count({ ...saved, limits: [] })).toBe(1)
  expect(count({ ...saved, ...withLimit(saved, { ...TAXI, unit: 'year' }, 50_000, SWISS), words: 'Ask first.' })).toBe(
    2,
  )
})

test('a rule that is put on has its usual number, and keeps one that is there', () => {
  expect(withLevel(saved, 'hotelBooking', 'inform').gaps?.hotelBooking).toBe('14')
  expect(withLevel(saved, 'delay', 'block')).toEqual({ levels: { ...saved.levels, delay: 'block' } })
  expect(withLevel(saved, 'delay', 'off').gaps).toBeUndefined()
})

test('of a sheet that somebody else saved meanwhile, only what the person typed is kept', () => {
  const mine = {
    ...typed({ guests: '90', 'meals.PT.dinner': '36', [limitId(TAXI)]: '60' }),
    levels: { ...saved.levels, duplicate: 'off' as const },
  }
  const theirs = draftOf(
    {
      ...RULES,
      meals: {
        level: 'warn',
        amounts: [
          { ...everywhere, day: 9_000 },
          { ...portugal, country: 'JP' },
        ],
      },
      guests: { level: null, amount: 8_000 },
      limits: [],
      words: 'Ask first.',
    },
    SWISS,
  )
  const draft = rebased(mine, saved, theirs, SWISS)
  expect(draft.gaps).toMatchObject({ guests: '90', 'meals.PT.dinner': '36', 'meals.everywhere.day': '90' })
  // The number of a rule that they put off would say nothing without its level.
  expect(draft.levels).toMatchObject({ guests: 'warn', duplicate: 'off', [limitId(TAXI)]: 'block' })
  expect(draft.countries).toEqual(['JP', 'PT'])
  expect(draft.limits).toEqual([TAXI])
  expect(draft.words).toBe('Ask first.')
  // Without a change of one's own, it is theirs.
  expect(countChanges(rebased(saved, saved, theirs, SWISS), theirs, SWISS)).toBe(0)
})

test('a slip that would stop everybody is found, and only when it is new', () => {
  const levels = { ...saved.levels, delay: 'block' as const }
  expect(doubtsIn(typed({ delay: '6' }, { levels }), saved, SWISS)).toEqual({ days: 6, shut: [] })
  expect(doubtsIn(typed({ delay: '8' }, { levels }), saved, SWISS)).toEqual({ days: null, shut: [] })
  const shut = typed({ [limitId(TAXI)]: '0' })
  expect(doubtsIn(shut, saved, SWISS)).toEqual({ days: null, shut: ['taxi'] })
  expect(doubtsIn(shut, shut, SWISS)).toEqual({ days: null, shut: [] })
})

test('the amount for everywhere else is read apart from the sheet', () => {
  expect(nightIn(typed({ [ELSEWHERE]: '180' }), SWISS)).toBe(18_000)
  expect(nightIn(saved, SWISS)).toBeNull()
})

test('in a currency with three decimals, only the person says which of two amounts is meant', () => {
  const kuwait: Context = { ...SWISS, currency: 'KWD', country: 'KW', locale: 'en-GB' }
  const rules = { ...RULES, guests: { level: 'warn' as const, amount: 12_500 } }
  const before = draftOf(rules, kuwait)
  // What the page wrote has one meaning, in any language, and is no change.
  expect(before.gaps.guests).toBe('12.500')
  expect(wrongIn(before, kuwait, null)).toEqual({})
  expect(sheetOf(before, rules, kuwait)).toEqual(rules)
  expect(countChanges(before, draftOf(rules, { ...kuwait, locale: 'de-DE' }), kuwait)).toBe(0)

  const asked = { ...before, gaps: { ...before.gaps, guests: '1,284' } }
  expect(twoIn(asked, 'guests', kuwait)).toEqual({ decimals: 1_284, thousands: 1_284_000 })
  expect(wrongIn(asked, kuwait, null)).toEqual({ guests: 'two' })
  expect(countChanges(asked, before, kuwait)).toBe(1)
  const answered = { ...asked, ...withAnswer(asked, 'guests', 1_284, kuwait) }
  expect(sheetOf(answered, rules, kuwait).guests.amount).toBe(1_284)
  // Another text in the gap is a new one.
  expect(twoIn({ ...answered, gaps: { ...answered.gaps, guests: '1.285' } }, 'guests', kuwait)).not.toBeNull()

  // Somebody else saved meanwhile: the answer stays, and what they wrote keeps its meaning too.
  const next = draftOf({ ...rules, receipt: { level: 'warn', above: 7_500 } }, kuwait)
  const mine = rebased(answered, before, next, kuwait)
  expect(wrongIn(mine, kuwait, null)).toEqual({})
  expect(sheetOf(mine, rules, kuwait)).toMatchObject({ guests: { amount: 1_284 }, receipt: { above: 7_500 } })
})

test('digits are grouped as people do in the country of the company', () => {
  const india: Context = { ...SWISS, currency: 'USD', country: 'IN', locale: 'en-GB' }
  expect(nightIn(typed({ [ELSEWHERE]: '1,23,456' }), india)).toBe(12_345_600)
})
