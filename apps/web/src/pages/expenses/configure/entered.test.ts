import { expect, test } from 'vitest'
import { hasOwnMileage } from './entered.ts'
import type { ListedRate, MileageRates } from './types.ts'

const DAY = '2027-03-01'
const rate = (of: Partial<ListedRate>): ListedRate =>
  ({ id: 'r', vehicleKind: 'car', fromDay: '2027-01-01', perKm: null, ...of }) as ListedRate
const withRates = (...rates: ListedRate[]) => ({ rates }) as MileageRates

test('a rate by the mile is a rate that the company entered', () => {
  expect(hasOwnMileage(withRates(rate({ perMile: '0.765' })), DAY)).toBe(true)
})

test('so is a rate by the kilometre, today or from a later day on', () => {
  expect(hasOwnMileage(withRates(rate({ perKm: '0.75' })), DAY)).toBe(true)
  expect(hasOwnMileage(withRates(rate({ perKm: '0.75', fromDay: '2027-06-01' })), DAY)).toBe(true)
})

test('going back to the official rate, or no decision at all, is none', () => {
  expect(hasOwnMileage(withRates(rate({})), DAY)).toBe(false)
  expect(hasOwnMileage(withRates(), DAY)).toBe(false)
})
