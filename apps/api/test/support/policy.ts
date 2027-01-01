import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import type { Db } from '../../src/db/client.ts'
import { type ExpenseInput, seedCategory } from './expenses.ts'
import { answerOf, type ReportCompany } from './report-company.ts'

// The policy of the approved screens, in an invented company in Geneva. Amounts are in centimes.

export const ZURICH = { city: 'Zurich', cityId: 2657896 }
export const NEW_YORK = { city: 'New York', cityId: 5128581 }
const everywhere = { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 }
const portugal = { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: 3_500, day: 5_500 }

/** Categories by what they are for. */
export type Categories = Awaited<ReturnType<typeof categoriesOf>>
export async function categoriesOf(superDb: Db, companyId: string) {
  const add = (kind: 'meal' | 'hotel' | 'train' | 'flight' | 'taxi' | 'software' | 'training') =>
    seedCategory(superDb, companyId, { kind })
  return {
    ...{ meals: await add('meal'), hotels: await add('hotel'), journeys: await add('train') },
    ...{ flights: await add('flight'), taxi: await add('taxi') },
    ...{ phone: await add('software'), training: await add('training') },
  }
}

const sheetOf = ({ taxi, phone, training }: Categories) => ({
  version: 0,
  meals: { level: 'warn', amounts: [everywhere, portugal] },
  guests: { level: 'warn', amount: 8_000 },
  hotels: { level: 'warn' },
  hotelBooking: { level: null, days: null },
  shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
  longFlight: { level: 'warn', days: 30, travelClass: 'premium-economy' },
  longFlightFromKm: 3_500,
  city: { country: 'CH', city: 'Geneva', cityId: 2660646 },
  train: { level: 'inform', travelClass: 'second' },
  limits: [
    { categoryId: taxi, unit: 'expense', amount: 5_000, level: 'block' },
    { categoryId: phone, unit: 'month', amount: 5_000, level: 'warn' },
    { categoryId: training, unit: 'year', amount: 100_000, level: 'inform' },
  ],
  receipt: { level: null, above: null },
  delay: { level: null, days: null },
  duplicate: { level: null },
  neverPaid: [],
  words: null,
})
type Sheet = ReturnType<typeof sheetOf>

/** Writes the policy as the administrator does, with what `change` makes of it, and the amounts for a night. */
export async function writePolicy(
  { adam }: Pick<ReportCompany, 'adam'>,
  categories: Categories,
  change: (sheet: Sheet) => object = (sheet) => sheet,
): Promise<void> {
  const { body } = await answerOf(adam.call('GET', '/policy'))
  const saved = await answerOf(adam.call('PUT', '/policy', { ...change(sheetOf(categories)), version: body.version }))
  expect(saved.status).toBe(200)
  const places = [
    { country: null, city: null, cityId: null, amount: 18_000 },
    { country: 'CH', ...ZURICH, amount: 22_000 },
    { country: 'US', ...NEW_YORK, amount: 32_000 },
  ]
  expect((await adam.call('PUT', '/policy/places', { mode: 'replace', places })).statusCode).toBe(200)
}

/** What the team of a person has in place of a rule. */
export async function makeException(
  { adam }: Pick<ReportCompany, 'adam'>,
  teamId: string,
  exception: object,
): Promise<void> {
  const made = await adam.call('POST', '/policy/exceptions', { id: randomUUID(), teamId, ...exception })
  expect(made.statusCode).toBe(201)
}

/** An expense of this amount, as the seeds take it. */
export const costs = (amount: number, more: ExpenseInput): ExpenseInput => ({ amount, spentOn: '2026-12-09', ...more })
