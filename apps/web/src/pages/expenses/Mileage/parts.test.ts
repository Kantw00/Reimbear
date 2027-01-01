import { mileageAmount } from '@reimbear/core'
import { expect, test } from 'vitest'
import { RULES } from '../../../../../../packages/countries/src/data/index.ts'
import expenses from '../../../i18n/locales/en/expenses.json' with { type: 'json' }
import { linesOf, partsOf, yearOf } from './parts.ts'

const paid = { includesFuel: true, roundsUpKilometre: false }
// The French scale for a car of 5 CV: https://www.service-public.gouv.fr/particuliers/actualites/A14686
const french = {
  kind: 'scale' as const,
  currency: 'EUR',
  bands: [
    { upToKm: 5000, perKm: '0.636', plus: '0' },
    { upToKm: 20_000, perKm: '0.357', plus: '1395' },
    { upToKm: null, perKm: '0.427', plus: '0' },
  ],
  ...paid,
}

test('a trip that crosses a band of the scale has a part on each side', () => {
  // 5,174 km pay 5,174 × 0.357 + 1,395 = 3,242.12, and 4,862 km pay 4,862 × 0.636 = 3,092.23. In between: 149.89.
  const parts = partsOf(french, { metres: 312_000, metresBefore: 4_862_000 })
  expect(parts).toEqual([
    { kind: 'distance', metres: 138_000, perKm: '0.636', amount: 87_77 },
    { kind: 'distance', metres: 174_000, perKm: '0.357', amount: 62_12 },
  ])
  expect(parts.reduce((sum, { amount }) => sum + amount, 0)).toBe(149_89)
})

test('where two bands do not join, the step between them is a part of its own', () => {
  // The same scale for a car of 3 CV. A year of 20,000 km is worth 20,000 × 0.316 + 1,065 = 7,385 by one band, and
  // 20,000 × 0.370 = 7,400 by the next.
  const small = {
    ...french,
    bands: [
      { upToKm: 5000, perKm: '0.529', plus: '0' },
      { upToKm: 20_000, perKm: '0.316', plus: '1065' },
      { upToKm: null, perKm: '0.370', plus: '0' },
    ],
  }
  const step = { kind: 'step', at: 20_000_000, amount: 15_00 }
  const after = { kind: 'distance', metres: 5_000, perKm: '0.370', amount: 1_85 }
  expect(partsOf(small, { metres: 10_000, metresBefore: 19_995_000 })).toEqual([
    { kind: 'distance', metres: 5_000, perKm: '0.316', amount: 1_58 },
    step,
    after,
  ])
  // The trip that starts there is the first one paid by the next band. The one that ends there is not.
  expect(partsOf(small, { metres: 5_000, metresBefore: 20_000_000 })).toEqual([step, after])
  expect(partsOf(small, { metres: 5_000, metresBefore: 19_995_000 })).toHaveLength(1)
  expect(partsOf(small, { metres: 5_000, metresBefore: 20_005_000 })).toEqual([after])
})

test('the parts of a trip through every band of a country add up to its amount', () => {
  const scales = Object.values(RULES)
    .flatMap(({ mileage }) => (mileage ?? []).flatMap(({ value }) => value))
    .flatMap(({ rule }) => (rule.kind === 'scale' ? [{ ...rule, bands: [...rule.bands], ...paid }] : []))
  expect(scales.length).toBeGreaterThan(5)
  for (const rule of scales) {
    const trip = { metres: 60_000_000, metresBefore: 7_300 }
    const parts = partsOf(rule, trip)
    expect(parts.reduce((sum, { amount }) => sum + amount, 0)).toBe(mileageAmount(rule, trip))
    for (const part of parts) {
      if (part.kind === 'step') continue
      const alone = mileageAmount(
        { kind: 'rate', currency: rule.currency, perKm: part.perKm },
        { ...part, metresBefore: 0 },
      )
      // Each end of a band is rounded, so a line can be off by the smallest coin.
      expect(Math.abs(part.amount - alone)).toBeLessThanOrEqual(1)
    }
  }
})

test('a rate has one part, and a kilometre that was started counts where the country says so', () => {
  const rate = { kind: 'rate' as const, currency: 'EUR', perKm: '0.313', ...paid }
  expect(partsOf(rate, { metres: 12_300, metresBefore: 90_000 })).toEqual([
    { kind: 'distance', metres: 12_300, perKm: '0.313', amount: 3_85 },
  ])
  // 13 × 0.313 = 4.069
  expect(partsOf({ ...rate, roundsUpKilometre: true }, { metres: 12_300, metresBefore: 0 })).toEqual([
    { kind: 'distance', metres: 13_000, perKm: '0.313', amount: 4_07 },
  ])
})

test('the year says where the rate changes next, and which way', () => {
  expect(yearOf(french, { metres: 312_000, metresBefore: 4_862_000 })).toEqual({
    before: 4_862_000,
    after: 5_174_000,
    boundary: 5_000_000,
    paysMore: false,
  })
  expect(yearOf(french, { metres: 10_000, metresBefore: 19_000_000 })).toMatchObject({
    boundary: 20_000_000,
    paysMore: true,
  })
  expect(yearOf(french, { metres: 10_000, metresBefore: 20_000_000 })).toMatchObject({ boundary: null })
})

test('every class of a vehicle in the rules of a country has its words', () => {
  const options = Object.values(RULES).flatMap(({ mileage }) => (mileage ?? []).flatMap(({ value }) => value))
  const classes = new Set(options.flatMap(({ variant, system }) => [variant, system]).filter((one) => one !== null))
  expect(classes.size).toBeGreaterThan(10)
  expect([...classes].filter((one) => !Object.hasOwn(expenses.mileage.classes, one))).toEqual([])
})

test('a rate by the mile has one line, calculated from the miles', () => {
  const rule = { kind: 'rate' as const, currency: 'USD', perMile: '0.725', ...paid, includesFuel: null }
  // 0.6 x 72.5 cents are 43.5, and 43.518 by the metres.
  const trip = { metres: 966, hundredthsOfMile: 60, metresBefore: 1_000 }
  expect(linesOf(rule, trip)).toEqual([{ kind: 'miles', trip, perMile: '0.725', amount: 44 }])
  expect(linesOf(french, { metres: 1_000, metresBefore: 0 })).toEqual(
    partsOf(french, { metres: 1_000, metresBefore: 0 }),
  )
})
