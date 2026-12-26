import { COUNTRIES, COUNTRY_CODES, type Dated, mileageAmount, withSupplement } from '@reimbear/core'
import { describe, expect, test } from 'vitest'
import { rulesOf } from '../src/index.ts'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT = /^-?\d+(\.\d+)?$/

function isDay(text: string): boolean {
  return DAY.test(text) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text)
}

function expectSortedDays(list: readonly Dated<unknown>[]) {
  const days = list.map((entry) => entry.from)
  expect(days.length).toBeGreaterThan(0)
  expect(days.filter((day) => !isDay(day))).toEqual([])
  expect(days).toEqual([...new Set(days)].sort())
}

describe.each(COUNTRY_CODES)('%s', (code) => {
  const rules = rulesOf(code)
  const mileage = rules.mileage ?? []
  const options = mileage.flatMap((entry) => entry.value)

  test('has rules under its own code, which no accountant has checked yet', () => {
    expect(rules.country).toBe(code)
    expect(rules.checked).toBe(false)
  })

  test('lists its values by date, never two on one day', () => {
    expectSortedDays(rules.vat)
    if (rules.mileage) expectSortedDays(rules.mileage)
    if (rules.electricSupplementPercent) expectSortedDays(rules.electricSupplementPercent)
  })

  test('has whole VAT rates, with the reduced ones below the standard rate from high to low', () => {
    for (const { value } of rules.vat) {
      const rates = [value.standard, ...value.reduced]
      expect(rates.every((rate) => Number.isInteger(rate) && rate > 0 && rate <= 3000)).toBe(true)
      expect(rates).toEqual([...new Set(rates)].sort((a, b) => b - a))
    }
  })

  test('knows its VAT rates since 1 January 2024', () => {
    expect(rules.vat[0]?.from).toBe('2024-01-01')
  })

  test('pays kilometres in its own currency, in decimal texts', () => {
    for (const { rule } of options) {
      expect(rule.currency).toBe(COUNTRIES[code])
      const amounts = rule.kind === 'rate' ? [rule.perKm] : rule.bands.flatMap((band) => [band.perKm, band.plus])
      expect(amounts.filter((amount) => !AMOUNT.test(amount))).toEqual([])
    }
  })

  test('has scales whose bands go up and end without a limit', () => {
    for (const { rule } of options) {
      if (rule.kind === 'rate') continue
      const limits = rule.bands.map((band) => band.upToKm ?? Number.POSITIVE_INFINITY)
      expect(limits).toEqual([...new Set(limits)].sort((a, b) => a - b))
      expect(limits.at(-1)).toBe(Number.POSITIVE_INFINITY)
    }
  })

  test('names each mileage option after what tells it apart, once per date', () => {
    for (const { value } of mileage) {
      expect(value.length).toBeGreaterThan(0)
      expect(new Set(value.map((option) => option.id)).size).toBe(value.length)
      for (const { id, vehicle, variant, system, purpose, includesFuel } of value) {
        const reduced = purpose === 'reduced' ? 'reduced' : null
        const parts = [vehicle, variant, system, reduced, includesFuel ? null : 'without-fuel']
        expect(id).toBe(parts.filter((part) => part !== null).join('-'))
        expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      }
    }
  })

  test('has limits that are whole numbers above zero, or none', () => {
    for (const { limits } of options) {
      for (const limit of [limits.yearlyKm, limits.monthlyAmount]) {
        expect(limit === null || (Number.isInteger(limit) && limit > 0)).toBe(true)
      }
    }
  })

  test('has rules that the calculation of a trip accepts', () => {
    const trip = { metres: 30_000_000, metresBefore: 1_000_000 }
    for (const { rule } of options) {
      expect(mileageAmount(rule, trip)).toBeGreaterThan(0)
      expect(mileageAmount(withSupplement(rule, 20), trip)).toBeGreaterThan(mileageAmount(rule, trip))
    }
  })

  test('says where each value was read, and when', () => {
    const values = { vat: rules.vat, mileage: rules.mileage, retention: rules.retentionYears }
    for (const [topic, value] of Object.entries(values)) {
      const sources = rules.sources.filter((source) => source.topic === topic)
      // A topic without a value names what was read, so that the product can show why there is none.
      expect(sources.length, topic).toBeGreaterThan(0)
      expect(sources.filter(({ confirmed }) => confirmed !== (value !== null))).toEqual([])
    }
    expect(rules.sources.filter(({ readOn }) => !isDay(readOn))).toEqual([])
  })

  test('has sources that a person can open, each once for a topic', () => {
    const addresses = rules.sources.map(({ url }) => url)
    expect(addresses.filter((url) => !/^https:\/\/[^/\s]+\/\S+$/.test(url))).toEqual([])
    // The addresses of web services answer programs, not a browser.
    expect(addresses.filter((url) => /\/ws\/|public-api|^https:\/\/api\./.test(url))).toEqual([])
    const named = rules.sources.map(({ topic, url }) => `${topic} ${url}`)
    expect(named).toEqual([...new Set(named)])
  })

  test('knows a rate until a day that is not before the rate starts', () => {
    for (const { from, value } of mileage) {
      for (const { knownUntil } of value) {
        // The bicycle of Belgium goes on after its last known day, and says so.
        if (knownUntil !== null) expect(isDay(knownUntil)).toBe(true)
        if (knownUntil !== null && !(code === 'BE' && from === '2027-01-01')) expect(knownUntil >= from).toBe(true)
      }
    }
  })
})
