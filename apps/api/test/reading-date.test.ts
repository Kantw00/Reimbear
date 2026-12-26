import type { ReceiptFields } from '@reimbear/reading'
import { describe, expect, test } from 'vitest'
import { withYear } from '../src/reading/date.ts'
import { LUNCH_FIELDS } from './support/reading-provider.ts'

const undated: ReceiptFields = { ...LUNCH_FIELDS, date: { value: null, certain: false } }

describe('the year that a receipt does not print', () => {
  test.each([
    ['of the same day', '12-24', '2026-12-24', '2026-12-24'],
    ['of the day before', '12-23', '2026-12-24', '2026-12-23'],
    ['of the year before, for a later day', '12-25', '2026-12-24', '2025-12-25'],
    ['of the year before, in January', '12-31', '2027-01-02', '2026-12-31'],
    ['of the last leap year', '02-29', '2027-01-02', '2024-02-29'],
    ['of this year, when it is a leap year', '02-29', '2028-03-01', '2028-02-29'],
    // 2100 is no leap year.
    ['of eight years before', '02-29', '2103-01-01', '2096-02-29'],
  ])('is that %s: %s, received on %s', (_, monthDay, receivedOn, expected) => {
    expect(withYear({ ...undated, monthDay }, receivedOn).date).toEqual({ value: expected, certain: false })
  })

  test('is not looked for when the date is whole, or when no day was read', () => {
    expect(withYear({ ...LUNCH_FIELDS, monthDay: '01-01' }, '2026-12-26').date).toEqual(LUNCH_FIELDS.date)
    expect(withYear(undated, '2026-12-26').date).toEqual(undated.date)
  })
})
