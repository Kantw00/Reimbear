import { expect, test } from 'vitest'
import type { SampleExpense } from '../../../../test/home-answers.ts'
import { contentRead } from './contentRead.ts'
import { sortOut } from './items.ts'
import type { Home } from './load.ts'
import { PARKING, receiptOf, untouchedOf } from './sample.ts'

const HOME: Home = {
  loose: [],
  drafts: [],
  underWay: [],
  paid: { reports: [], next: null },
  owed: { amount: 0, currency: 'CHF' },
  recent: [],
  receipts: new Map(),
  categories: new Map([[PARKING.id, PARKING]]),
  country: 'CH',
  account: null,
  isReading: true,
  isKeyMissing: false,
  hasPolicy: false,
  policyFacts: { meal: [], hotel: [], journey: [] },
}

type Case = {
  expense?: Partial<SampleExpense>
  values?: Record<string, unknown>
  doubtful?: string[]
  home?: Partial<Home>
}

/** What an expense of a Swiss company would get from its receipt. */
function readOf({ expense = {}, values = {}, doubtful = [], home = {} }: Case) {
  const receipt = receiptOf({}, doubtful, values)
  const all = {
    ...HOME,
    loose: [untouchedOf(receipt.id, expense)],
    receipts: new Map([[receipt.id, receipt]]),
    ...home,
  }
  const [item] = sortOut(all).waiting
  if (item?.kind !== 'unfinished') throw new Error('The expense does not wait')
  return contentRead(item.own, all)
}

test('at home, the printed VAT makes the lines, and what is without VAT is at 0%', () => {
  const taxes = [{ label: 'MWST', rate: 810, amount: 81 }]
  const read = readOf({ values: { total: 1281, taxes, tip: 200 } })
  expect(read).toMatchObject({
    country: 'CH',
    tip: 200,
    lines: [
      { vatRate: 810, gross: 1081, vat: 81 },
      { vatRate: 0, gross: 200, vat: 0 },
    ],
  })
  expect(read).not.toHaveProperty('taxes')
  expect(readOf({ values: { taxes: [] } })).toMatchObject({ lines: [{ vatRate: 0, gross: 1800, vat: 0 }] })
})

test('abroad, the taxes are as printed, and the names are on one line', () => {
  const taxes = [{ label: 'City\ntax', rate: null, amount: 90 }]
  const read = readOf({ values: { country: 'US', currency: 'USD', merchant: 'Harbor\n Diner', taxes } })
  expect(read).toMatchObject({ merchant: 'Harbor Diner', taxes: [{ label: 'City tax', rate: null, amount: 90 }] })
  expect(read).not.toHaveProperty('lines')
})

test('what the policy goes by comes along, for a category that it is asked of', () => {
  const hotel = { ...PARKING, id: 'hotel', kind: 'hotel' as const }
  const facts = (certain: boolean) => ({
    city: { value: { name: 'Zurich', id: 2657896 }, certain: true },
    nights: { value: 3, certain },
    meal: { value: 'dinner', certain: true },
  })
  const home = {
    categories: new Map([PARKING, hotel].map((one) => [one.id, one])),
    policyFacts: { meal: ['meal', 'city'], hotel: ['city', 'nights'], journey: [] } as const,
  }
  const stay = (certain: boolean, more: Case = {}) =>
    readOf({ home, values: { categoryId: 'hotel', facts: facts(certain) }, ...more })
  expect(stay(true)).toMatchObject({ city: 'Zurich', cityId: 2657896, nights: 3 })
  expect(stay(true)).not.toHaveProperty('meal')
  expect(stay(true, { expense: { nights: 2 } })).not.toHaveProperty('nights')
  const parking = stay(true, { values: { facts: facts(true) } })
  for (const name of ['city', 'nights', 'meal']) expect(parking).not.toHaveProperty(name)
  // One that was hard to read is looked at first.
  expect(stay(false)).toBeNull()
  expect(stay(false, { home: { ...home, policyFacts: HOME.policyFacts } })).not.toBeNull()
})

test('the category that the person chose stays', () => {
  const taxi = { ...PARKING, id: 'taxi' }
  const categories = new Map([PARKING, taxi].map((one) => [one.id, one]))
  expect(readOf({ expense: { categoryId: 'taxi' }, home: { categories } })).toMatchObject({ categoryId: 'taxi' })
})

test.each<[string, Case]>([
  ['the reading doubts a field', { doubtful: ['total'] }],
  ['the day was not read', { values: { date: null } }],
  ['the taxes were not read', { values: { taxes: null } }],
  ['the VAT does not explain the total', { values: { taxes: [{ label: 'MWST', rate: null, amount: 81 }] } }],
  ['a printed tax has no name', { values: { country: 'US', taxes: [{ label: ' ', rate: null, amount: 9 }] } }],
  ['no category stands for the kind', { values: { categoryId: null } }],
  ['the category is archived', { home: { categories: new Map([[PARKING.id, { ...PARKING, archived: true }]]) } }],
  [
    'the category asks who took part',
    { home: { categories: new Map([[PARKING.id, { ...PARKING, needsAttendees: true }]]) } },
  ],
  ['the person typed the merchant', { expense: { merchant: 'Parking' } }],
  ['the person chose another country', { expense: { country: 'IT' } }],
  ['the person chose another currency', { expense: { currency: 'EUR' } }],
  ['the person typed the rate', { expense: { rateSource: 'typed', rate: '0.9' } }],
  ['the country of the company is not known', { home: { country: null } }],
])('nothing is saved without a look when %s', (_when, one) => {
  expect(readOf(one)).toBeNull()
})

test('at home too, a company that keeps its taxes as printed gets them with their names', () => {
  const taxes = [{ label: 'Sales Tax', rate: null, amount: 90 }]
  const values = { country: 'US', currency: 'USD', taxes }
  const home = { country: 'US', taxMode: 'printed' as const, owed: { amount: 0, currency: 'USD' } }
  const read = readOf({ expense: { country: 'US', currency: 'USD' }, values, home })
  expect(read).toMatchObject({ taxes })
  expect(read).not.toHaveProperty('lines')
})
