import { cityById } from '@reimbear/places'
import type { ReadFacts, ReceiptFields } from '@reimbear/reading'
import { describe, expect, test } from 'vitest'
import { mealAt, withFacts } from '../src/reading/facts.ts'
import { LUNCH_FIELDS } from './support/reading-provider.ts'

// What the server proposes of what a receipt tells. The numbers of the cities are those of GeoNames.
const ZURICH = 2657896
const GENEVA = 2660646
const LUGANO = 2659836
const NEW_YORK = 5128581
const LISBON = 2267057
const HAMBURG = 2911298
const BERLIN = 2950159

const sure = <T>(value: T) => ({ value, certain: true })
const context = { categoryKind: null, language: 'en', today: '2027-01-01' } as const

const factsOf = (read: Partial<ReceiptFields>, more: Partial<Parameters<typeof withFacts>[1]> = {}): ReadFacts =>
  withFacts({ ...LUNCH_FIELDS, ...read }, { ...context, ...more }).facts ?? {}

describe('the meal', () => {
  test.each([
    ['03:59', null],
    ['04:00', 'breakfast'],
    ['10:30', 'breakfast'],
    ['10:31', null],
    ['11:29', null],
    ['11:30', 'lunch'],
    ['14:30', 'lunch'],
    ['14:31', null],
    ['17:59', null],
    ['18:00', 'dinner'],
    ['23:59', 'dinner'],
    // Of the evening before, or no time at all.
    ['00:00', null],
    ['00:40', null],
  ])('at %s is %s', (time, meal) => {
    expect(mealAt(time)).toBe(meal)
  })

  test.each([
    ['meal', { meal: sure('dinner') }],
    ['entertainment', { meal: sure('dinner') }],
    ['hotel', {}],
    ['parking', {}],
    [null, {}],
  ])('is proposed for a category of the kind %s only if that stands for meals', (categoryKind, expected) => {
    expect(factsOf({ time: '20:14' }, { categoryKind })).toEqual(expected)
  })

  test('is not proposed without a time, nor between two meals', () => {
    expect(factsOf({}, { categoryKind: 'meal' })).toEqual({})
    expect(factsOf({ time: '16:00' }, { categoryKind: 'meal' })).toEqual({})
  })
})

describe('a stay', () => {
  const stayOf = (name: string, country: string | null, more: Partial<Parameters<typeof withFacts>[1]> = {}) =>
    factsOf({ stay: { city: { name, country }, nights: 3, certain: true } }, { categoryKind: 'hotel', ...more })

  test('has its city from the list, in the language of the person, and its nights', () => {
    expect(stayOf('Zurich', 'CH')).toEqual({ city: sure({ name: 'Zurich', id: ZURICH }), nights: sure(3) })
    expect(stayOf('Geneva', 'CH', { language: 'fr' }).city).toEqual(sure({ name: 'Genève', id: GENEVA }))
    expect(stayOf('Geneva', 'CH', { language: 'de' }).city).toEqual(sure({ name: 'Genf', id: GENEVA }))
  })

  test('is in the country of the purchase where no other one was read', () => {
    expect(stayOf('Geneva', null).city).toEqual(sure({ name: 'Geneva', id: GENEVA }))
    // The booking site is in the Netherlands, and the hotel is not.
    const country = sure('NL')
    const stay = { city: { name: 'Zurich', country: 'CH' }, nights: null, certain: true }
    expect(factsOf({ country, stay }, { categoryKind: 'hotel' })).toEqual({
      city: sure({ name: 'Zurich', id: ZURICH }),
    })
  })

  test('keeps the text of a city that the list does not know, or knows twice', () => {
    expect(stayOf('Oberunterstadt', 'CH').city).toEqual(sure({ name: 'Oberunterstadt', id: null, country: 'CH' }))
    expect(stayOf('Frankfurt', 'DE').city).toEqual(sure({ name: 'Frankfurt', id: null, country: 'DE' }))
  })

  test('keeps the country beside such a city: its own, or else that of the purchase, or none', () => {
    const inBelgium = { country: sure('BE') }
    const cityOf = (country: string | null, more: Partial<ReceiptFields>) =>
      factsOf(
        { ...more, stay: { city: { name: 'Portland', country }, nights: 1, certain: true } },
        { categoryKind: 'hotel' },
      ).city?.value
    expect(cityOf('US', inBelgium)).toEqual({ name: 'Portland', id: null, country: 'US' })
    expect(cityOf(null, inBelgium)).toEqual({ name: 'Portland', id: null, country: 'BE' })
    expect(cityOf(null, { country: { value: null, certain: false } })).toEqual({ name: 'Portland', id: null })
    expect(cityOf(null, { country: { value: 'QQ', certain: false } })).toEqual({ name: 'Portland', id: null })
  })

  test('has no city that could not be saved', () => {
    for (const name of ['https://example.com', 'Zu\u0000rich', '\u200b'])
      expect(stayOf(name, 'XK')).toEqual({ nights: sure(3) })
  })

  test('is doubted as a whole', () => {
    const stay = { city: { name: 'Zurich', country: 'CH' }, nights: 2, certain: false }
    expect(factsOf({ stay }, { categoryKind: 'hotel' })).toEqual({
      city: { value: { name: 'Zurich', id: ZURICH }, certain: false },
      nights: { value: 2, certain: false },
    })
  })

  test('of a restaurant has a city and no nights, and that of anything else has nothing', () => {
    const stay = { city: { name: 'Lugano', country: 'CH' }, nights: 1, certain: true }
    expect(factsOf({ stay }, { categoryKind: 'meal' })).toEqual({ city: sure({ name: 'Lugano', id: LUGANO }) })
    expect(factsOf({ stay }, { categoryKind: 'office' })).toEqual({})
  })
})

describe('a journey', () => {
  const FLIGHT = {
    by: 'flight',
    from: { name: 'GVA', country: null },
    to: { name: 'JFK', country: null },
    departsOn: '2027-02-15',
    bookedOn: '2026-11-13',
    certain: true,
  } as const

  test('has its cities by the codes of their airports, its days, and what it goes by', () => {
    expect(factsOf({ journey: FLIGHT })).toEqual({
      travelsBy: sure('flight'),
      fromCity: sure({ name: 'Geneva', id: GENEVA }),
      toCity: sure({ name: 'New York', id: NEW_YORK }),
      bookedOn: sure('2026-11-13'),
      departsOn: sure('2027-02-15'),
    })
  })

  test('has its cities by their names', () => {
    const journey = { ...FLIGHT, from: { name: 'Geneva', country: 'CH' }, to: { name: 'Lisbon', country: 'PT' } }
    expect(factsOf({ journey })).toMatchObject({ fromCity: sure({ id: GENEVA }), toCity: sure({ id: LISBON }) })
  })

  test('of a train, a city without a country can be in that of the seller', () => {
    const between = { from: { name: 'Hamburg', country: 'DE' }, to: { name: 'Geneva', country: null } }
    expect(factsOf({ journey: { ...FLIGHT, by: 'train', ...between } })).toMatchObject({
      travelsBy: sure('train'),
      fromCity: sure({ id: HAMBURG }),
      toCity: sure({ id: GENEVA }),
    })
    // There are several of this name in the world, and who sells a flight says nothing of where it goes.
    expect(factsOf({ journey: { ...FLIGHT, ...between } }).toCity).toEqual(sure({ name: 'Geneva', id: null }))
  })

  test('keeps a code that no airport has as it was read', () => {
    expect(factsOf({ journey: { ...FLIGHT, to: { name: 'XXX', country: null } } }).toCity).toEqual(
      sure({ name: 'XXX', id: null }),
    )
  })

  test('has no day of a booking that its expense could not be saved with', () => {
    expect(factsOf({ journey: { ...FLIGHT, bookedOn: '2027-01-02' } })).not.toHaveProperty('bookedOn')
    expect(factsOf({ journey: { ...FLIGHT, bookedOn: '2027-01-01' } }).bookedOn).toEqual(sure('2027-01-01'))
    expect(factsOf({ journey: { ...FLIGHT, bookedOn: null } })).not.toHaveProperty('bookedOn')
  })

  test.each([
    ['a name and a code of one city', { name: 'Tokyo', country: 'JP' }, { name: 'NRT', country: null }, false],
    ['two airports of one city', { name: 'LHR', country: null }, { name: 'LGW', country: null }, false],
    [
      'one name that the list knows twice',
      { name: 'Frankfurt', country: 'DE' },
      { name: 'Frankfurt', country: null },
      false,
    ],
    ['one name in two countries', { name: 'Halle', country: 'DE' }, { name: 'Halle', country: 'BE' }, true],
    ['two cities', { name: 'Tokyo', country: 'JP' }, { name: 'KIX', country: null }, true],
  ])('between %s is certain or not', (_, from, to, certain) => {
    const facts = factsOf({ journey: { ...FLIGHT, from, to } })
    expect(Object.values(facts).map((fact) => fact.certain)).toEqual(Array(5).fill(certain))
  })

  test('is doubted as a whole', () => {
    const facts = factsOf({ journey: { ...FLIGHT, certain: false } })
    expect(Object.values(facts).map(({ certain }) => certain)).toEqual(Array(5).fill(false))
  })
})

test('what the facts were made of is not kept beside them', () => {
  const stay = { city: { name: 'Berlin', country: 'DE' }, nights: 1, certain: true }
  const kept = withFacts({ ...LUNCH_FIELDS, time: '12:10', stay }, { ...context, categoryKind: 'meal' })
  expect(kept).toEqual({ ...LUNCH_FIELDS, facts: { meal: sure('lunch'), city: sure({ name: 'Berlin', id: BERLIN }) } })
  expect(withFacts(LUNCH_FIELDS, context)).toEqual({ ...LUNCH_FIELDS, facts: {} })
})

test('the cities of these tests are those of the list', () => {
  const names = [ZURICH, GENEVA, LUGANO, NEW_YORK, LISBON, HAMBURG, BERLIN].map((id) => cityById(id)?.names.en)
  expect(names).toEqual(['Zurich', 'Geneva', 'Lugano', 'New York', 'Lisbon', 'Hamburg', 'Berlin'])
})
