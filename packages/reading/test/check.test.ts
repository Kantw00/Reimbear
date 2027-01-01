import { describe, expect, it } from 'vitest'
import { EXPENSE_KINDS, type ReceiptFields, reviewReading } from '../src/index.ts'
import { FIELDS, HINTS } from './samples.ts'

const NAMES = ['merchant', 'country', 'date', 'total', 'currency', 'taxes', 'tip', 'kind'] as const

/** The names of the fields that are no longer certain once a reading was reviewed. */
function doubts(changes: Partial<ReceiptFields>): string[] {
  const reviewed = reviewReading({ ...FIELDS, ...changes }, HINTS)
  return NAMES.filter((name) => !reviewed[name].certain)
}

const sure = <T>(value: T) => ({ value, certain: true })

describe('reviewReading', () => {
  it('leaves a coherent reading as it is', () => {
    expect(reviewReading(FIELDS, HINTS)).toEqual(FIELDS)
  })

  it('never raises certainty and never changes a value', () => {
    const unsure = Object.fromEntries(NAMES.map((name) => [name, { ...FIELDS[name], certain: false }]))
    const fields = { ...FIELDS, ...unsure } as ReceiptFields
    expect(reviewReading(fields, HINTS)).toEqual(fields)

    const wrong: ReceiptFields = { ...FIELDS, date: sure('2031-01-01'), total: sure(-5), currency: sure('ZZZ') }
    const reviewed = reviewReading(wrong, HINTS)
    for (const name of NAMES) expect(reviewed[name].value).toEqual(wrong[name].value)
  })

  it('does not touch the reading it is given', () => {
    const fields = { ...FIELDS, total: sure(-5) }
    reviewReading(fields, HINTS)
    expect(fields.total.certain).toBe(true)
  })

  it.each([
    ['2026-12-26', []],
    ['2026-12-27', ['date']],
    ['2024-12-26', []],
    ['2024-12-25', ['date']],
  ])('checks a receipt of %s against today', (date, expected) => {
    expect(doubts({ date: sure(date) })).toEqual(expected)
  })

  it.each([
    [0, 'CHF', true],
    [-10810, 'CHF', true],
    [1, 'CHF', false],
    [10_000_001, 'CHF', false],
    [150_000, 'VND', false],
    [48_000_000, 'VND', false],
    [1_250_000_000, 'IDR', false],
    [320_000, 'JPY', false],
  ])('checks a total of %i in %s', (total, currency, doubtful) => {
    const changes = { total: sure(total), currency: sure(currency), taxes: sure([]) }
    expect(doubts(changes)).toEqual(doubtful ? ['total'] : [])
  })

  it.each(['ZZZ', 'XXX', 'chf', 'EURO'])('doubts the currency %s', (currency) => {
    expect(doubts({ currency: sure(currency) })).toEqual(['currency'])
  })

  it.each(['EU', 'UK', 'ZZ', 'jp'])('doubts the country %s', (country) => {
    expect(doubts({ country: sure(country), taxes: sure([]) })).toEqual(['country'])
  })

  // The last one is Kosovo, which has no code in ISO 3166.
  it.each(['JP', 'VN', 'TW', 'ET', 'GB', 'XK'])('knows the country %s', (country) => {
    expect(doubts({ country: sure(country) })).toEqual([])
  })

  it.each(EXPENSE_KINDS)('has nothing against the kind %s', (kind) => {
    expect(doubts({ kind: sure(kind) })).toEqual([])
  })

  // The rates of France, 20%, 10% and 5.5%: https://www.service-public.gouv.fr/professionnels-entreprises/vosdroits/F23567
  // Amounts worked by hand: 100.00 at 20% is 20.00; 50.00 at 10% is 5.00; 10.00 at 5.5% is 0.55.
  it.each([
    ['one rate', 12000, [[2000, 2000]], false],
    [
      'two rates',
      17500,
      [
        [2000, 2000],
        [1000, 500],
      ],
      false,
    ],
    [
      'three rates',
      18555,
      [
        [2000, 2000],
        [1000, 500],
        [550, 55],
      ],
      false,
    ],
    ['a tax that is one cent off', 12000, [[2000, 1999]], false],
    ['a tax with a digit misread', 12000, [[2000, 2600]], true],
    ['a tax that is too low', 12000, [[2000, 200]], true],
    ['a rate misread', 12000, [[1000, 2000]], true],
    ['a tax without a rate', 12000, [[0, 2000]], true],
    [
      'a rate of zero beside another one',
      13000,
      [
        [2000, 2000],
        [0, 0],
      ],
      false,
    ],
    ['a negative tax', 12000, [[2000, -2000]], true],
    ['no tax at all', 12000, [], false],
  ])('compares the VAT with the total: %s', (_, total, lines, doubtful) => {
    const taxes = lines.map(([rate = 0, amount = 0]) => ({ label: 'TVA', rate, amount }))
    const changes = { country: sure('FR'), total: sure(total), currency: sure('EUR'), taxes: sure(taxes) }
    expect(doubts(changes)).toEqual(doubtful ? ['taxes'] : [])
    // Outside the countries whose VAT we know, the same amounts are only compared with the total.
    expect(doubts({ ...changes, country: sure('US') })).toEqual([])
    expect(doubts({ ...changes, country: { value: null, certain: false } })).toEqual(['country'])
  })

  it('knows the VAT of the country of the receipt only', () => {
    const changes = { total: sure(12000), taxes: sure([{ label: 'Tax', rate: 1000, amount: 2000 }]) }
    expect(doubts({ ...changes, country: sure('JP') })).toEqual([])
    expect(doubts({ ...changes, country: sure('DE') })).toEqual(['taxes'])
  })

  // 100.00 at 20% is 20.00, and a tip of 10.00.
  it.each([
    ['a tip without tax', 13000, 1000, []],
    ['a service charge within the taxed price', 12000, 1000, []],
    ['a part that the tip does not explain', 14000, 1000, ['taxes']],
    ['a tax too high for the total', 11000, 1000, ['taxes']],
    ['a negative tip', 12000, -1000, ['tip']],
    ['a tip above the total', 12000, 13000, ['total', 'tip']],
  ])('takes the tip into account: %s', (_, total, tip, expected) => {
    const taxes = sure([{ label: 'TVA', rate: 2000, amount: 2000 }])
    const changes = { country: sure('FR'), currency: sure('EUR'), total: sure(total), tip: sure(tip), taxes }
    expect(doubts(changes)).toEqual(expected)
  })

  it('accepts a tax without a printed rate, unless the others already exceed the total', () => {
    const unknown = { label: 'TVA', rate: null, amount: 55 }
    const taxes = sure([{ label: 'TVA', rate: 2000, amount: 2000 }, unknown])
    expect(doubts({ total: sure(13055), currency: sure('CHF'), taxes: sure([unknown]) })).toEqual([])
    expect(doubts({ total: sure(13055), taxes })).toEqual([])
    expect(doubts({ total: sure(11000), taxes })).toEqual(['taxes'])
  })

  it.each(['CH', 'US', 'IN'])('doubts both amounts when the taxes are more than the total in %s', (country) => {
    const taxes = sure([
      { label: 'A', rate: null, amount: 70 },
      { label: 'B', rate: null, amount: 51 },
    ])
    expect(doubts({ country: sure(country), total: sure(120), taxes })).toEqual(['total', 'taxes'])
    expect(doubts({ country: sure(country), total: sure(121), taxes })).toEqual([])
  })

  // Hungary, 27%: 4,990 Ft holds 1,060.87 Ft of tax. The receipt prints 1,061 Ft.
  it('accepts a tax rounded to whole forints', () => {
    const receipt = {
      country: sure('HU'),
      currency: sure('HUF'),
      taxes: sure([{ label: 'ÁFA', rate: 2700, amount: 106100 }]),
    }
    expect(doubts({ ...receipt, total: sure(499000) })).toEqual([])
    expect(doubts({ ...receipt, total: sure(490000) })).toEqual(['taxes'])
  })

  it('says nothing of the VAT when the total is unknown', () => {
    expect(doubts({ total: { value: null, certain: false } })).toEqual(['total'])
  })

  // Today is 26 December 2026, and the receipt is of the 20th.
  it.each([
    ['booked before it leaves', '2026-12-01', '2027-02-15', true],
    ['booked on the day of the receipt, for the same day', '2026-12-20', '2026-12-20', true],
    ['without a day of the booking', null, '2027-02-15', true],
    ['without any day', null, null, true],
    ['long over', null, '2025-01-02', true],
    ['booked after it left', '2026-12-10', '2026-12-09', false],
    ['booked after its own invoice', '2026-12-21', '2027-02-15', false],
    ['booked tomorrow', '2026-12-27', '2027-02-15', false],
    ['that left three years ago', null, '2023-12-20', false],
    ['three years from now', null, '2029-12-27', false],
  ])('a journey %s', (_, bookedOn, departsOn, certain) => {
    const journey = { by: 'flight', from: null, to: null, bookedOn, departsOn, certain: true } as const
    expect(reviewReading({ ...FIELDS, journey }, HINTS).journey).toEqual({ ...journey, certain })
    const doubted = { ...journey, certain: false }
    expect(reviewReading({ ...FIELDS, journey: doubted }, HINTS).journey).toEqual(doubted)
  })

  // The usual misreading of a return ticket.
  it.each([
    [{ name: 'GVA', country: null }, { name: 'GVA', country: null }, false],
    [{ name: 'Geneva', country: 'CH' }, { name: 'GENEVA', country: 'CH' }, false],
    [{ name: 'Geneva', country: 'CH' }, { name: 'Geneva', country: null }, false],
    [{ name: 'Geneva', country: 'CH' }, { name: 'Geneva', country: 'US' }, true],
    [{ name: 'GVA', country: null }, { name: 'JFK', country: null }, true],
    [{ name: 'GVA', country: null }, null, true],
  ])('a journey from %o to %o', (from, to, certain) => {
    const journey = { by: 'flight', from, to, bookedOn: null, departsOn: null, certain: true } as const
    expect(reviewReading({ ...FIELDS, journey }, HINTS).journey).toEqual({ ...journey, certain })
  })

  it('refuses a day of today that is not a date', () => {
    expect(() => reviewReading(FIELDS, { ...HINTS, today: '26/12/2026' })).toThrow('today')
  })
})
