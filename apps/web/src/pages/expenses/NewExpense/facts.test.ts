import type { ReadFacts } from '@reimbear/reading'
import { describe, expect, test } from 'vitest'
import { compareFact, type FactField, NO_FACTS } from './facts.ts'

describe('a fact beside what was read', () => {
  const facts: ReadFacts = {
    city: { value: { name: 'Zurich', id: 2657896 }, certain: true },
    toCity: { value: { name: 'Frankfurt', id: null }, certain: true },
    nights: { value: 3, certain: true },
  }
  const compared = (name: FactField, form: object, read: ReadFacts | undefined = facts) =>
    compareFact(name, { ...NO_FACTS, ...form }, read)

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
    expect(compareFact('nights', { ...NO_FACTS, nights: 3 }, undefined)).toBe('same')
  })
})
