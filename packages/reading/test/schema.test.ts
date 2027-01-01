import { describe, expect, it } from 'vitest'
import { EXPENSE_KINDS } from '../src/index.ts'
import { parseAnswer } from '../src/schema.ts'
import { ANSWER, FIELDS } from './samples.ts'

const parse = (changes: object) => parseAnswer(JSON.stringify({ ...ANSWER, ...changes }))

describe('parseAnswer', () => {
  it('turns decimal texts into whole numbers of the smallest unit', () => {
    expect(parse({})).toEqual({ isReceipt: true, fields: FIELDS })
  })

  // The number of decimals of each currency: ISO 4217, list one,
  // https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html
  it.each([
    ['EUR', '12.5', 1250],
    ['EUR', '12', 1200],
    ['EUR', '-12.05', -1205],
    ['EUR', '0.07', 7],
    ['EUR', '1.10', 110],
    ['EUR', '12.500', 1250],
    ['HUF', '4990', 499000],
    // Withdrawn, and still on a receipt that is a year old.
    ['BGN', '12.50', 1250],
    ['JPY', '4990', 4990],
    ['KWD', '1.234', 1234],
    ['KRW', '15000', 15000],
    ['BHD', '0.5', 500],
    ['TND', '7', 7000],
    ['VND', '150000', 150_000],
    ['IDR', '99999999999.00', 9_999_999_999_900],
  ])('reads a total of %s %s', (currency, total, expected) => {
    const result = parse({ currency: { value: currency, certain: true }, total: { value: total, certain: true } })
    expect(result?.fields.total).toEqual({ value: expected, certain: true })
  })

  it('drops an amount that is finer than its currency, rather than rounding it', () => {
    expect(parse({ total: { value: '12.345', certain: true } })?.fields.total).toEqual({ value: null, certain: false })
    const taxes = { value: [{ label: 'TVA', rate: '8.1', amount: '0.123' }], certain: true }
    expect(parse({ taxes })?.fields.taxes).toEqual({ value: null, certain: false })
  })

  // Quebec: https://www.revenuquebec.ca/en/businesses/consumption-taxes/gsthst-and-qst/
  it.each(['8.875', '9.975', '6.123456'])('keeps the amount of a tax whose rate of %s%% cannot be kept', (rate) => {
    const line = (value: string | null) => ({ label: 'Sales Tax', rate: value, amount: '7.10' })
    expect(parse({ taxes: { value: [line(rate), line('4')], certain: true } })?.fields.taxes).toEqual({
      value: [
        { label: 'Sales Tax', rate: null, amount: 710 },
        { label: 'Sales Tax', rate: 400, amount: 710 },
      ],
      certain: false,
    })
  })

  it.each([
    ['US', '8.875', true],
    ['CA', '9.975', true],
    ['FR', '8.875', false],
    [null, '8.875', false],
  ])('in the country %s, a rate of %s%% is no mistake of the reading: %s', (country, rate, certain) => {
    const taxes = { value: [{ label: 'Tax', rate, amount: '7.10' }], certain: true }
    expect(parse({ country: { value: country, certain: country !== null }, taxes })?.fields.taxes).toEqual({
      value: [{ label: 'Tax', rate: null, amount: 710 }],
      certain,
    })
  })

  it('doubts a rate that cannot be read in any country', () => {
    const taxes = { value: [{ label: 'Tax', rate: 'eight', amount: '7.10' }], certain: true }
    expect(parse({ country: { value: 'US', certain: true }, taxes })?.fields.taxes.certain).toBe(false)
  })

  it('accepts a tax whose rate is not printed', () => {
    const taxes = { value: [{ label: 'Tax', rate: null, amount: '7.10' }], certain: true }
    expect(parse({ taxes })?.fields.taxes).toEqual({
      value: [{ label: 'Tax', rate: null, amount: 710 }],
      certain: true,
    })
  })

  const undated = { value: null, certain: false }
  it('gives the month and the day of a receipt that prints no year', () => {
    const fields = parse({ date: undated, date_printed: '24 Dec', month_day: '12-24' })?.fields
    expect(fields).toMatchObject({ date: undated, datePrinted: '24 Dec', monthDay: '12-24' })
    expect(parse({ date: undated, month_day: '02-29' })?.fields.monthDay).toBe('02-29')
  })

  it.each([
    ['beside a whole date', { month_day: '12-20' }],
    ['when it does not exist', { date: undated, month_day: '02-30' }],
    ['when it is written in another way', { date: undated, month_day: '24.12.' }],
    ['when there is none', { date: undated, month_day: null }],
  ])('leaves out a month and a day %s', (_, changes) => {
    expect(parse(changes)?.fields).not.toHaveProperty('monthDay')
  })

  it.each([
    ['さくらマート', 'Sakura Mart', 'Sakura Mart'],
    ['Кафе Ромашка', 'Kafe Romashka', 'Kafe Romashka'],
    ['Ταβέρνα 7', 'Tavérna 7', 'Tavérna 7'],
    ['さくらマート', 'サクラ', null],
    ['さくらマート', null, null],
    ['Kafé Fjordgløtt', 'Kafe Fjordglott', null],
    ['24/7', '24/7', null],
    [null, 'Sakura Mart', null],
  ])('gives the name %s with %s in Latin letters as %s', (value, latin, expected) => {
    const merchant = { value, certain: value !== null }
    expect(parse({ merchant, merchant_latin: latin })?.fields.merchantLatin).toBe(expected)
  })

  it('is not certain of an amount whose currency is unknown', () => {
    const fields = parse({ currency: { value: null, certain: false } })?.fields
    expect(fields?.total).toEqual({ value: 10810, certain: false })
    expect(fields?.taxes.certain).toBe(false)
    expect(fields?.tip.certain).toBe(false)
  })

  it('is not certain of an amount in a currency that does not exist', () => {
    const fields = parse({ currency: { value: 'ZZZ', certain: true } })?.fields
    expect(fields?.currency.value).toBe('ZZZ')
    expect(fields?.total).toEqual({ value: 10810, certain: false })
  })

  it('keeps the doubts of the model', () => {
    const merchant = { value: 'Restaurant du L', certain: false }
    expect(parse({ merchant })?.fields.merchant).toEqual(merchant)
  })

  it.each(EXPENSE_KINDS)('reads the kind %s', (value) => {
    const kind = { value, certain: true }
    expect(parse({ kind })?.fields.kind).toEqual(kind)
  })

  it('is never certain of a value that is missing', () => {
    expect(parse({ merchant: { value: null, certain: true } })?.fields.merchant).toEqual({
      value: null,
      certain: false,
    })
  })

  describe('reads what the policy of a company asks for', () => {
    it('as nothing where the document does not show it, as in an answer from before', () => {
      const fields = parse({})?.fields
      for (const name of ['time', 'stay', 'journey']) expect(fields).not.toHaveProperty(name)
      expect(parse({ time: undefined, stay: undefined, journey: undefined })).toEqual({
        isReceipt: true,
        fields: FIELDS,
      })
    })

    it.each([
      ['19:42', '19:42'],
      ['9:05', '09:05'],
      ['00:00', '00:00'],
      ['19:42:11', '19:42'],
      [' 19:42 ', '19:42'],
      ['24:10', undefined],
      ['7:42 PM', undefined],
      ['19.42', undefined],
      ['evening', undefined],
    ])('a time of %j as %j', (time, expected) => {
      expect(parse({ time })?.fields.time).toBe(expected)
    })

    it.each([
      ['Zurich, CH', { name: 'Zurich', country: 'CH' }],
      ['GVA', { name: 'GVA', country: null }],
      ['Washington, D.C., US', { name: 'Washington, D.C.', country: 'US' }],
      ['Zurich', { name: 'Zurich', country: null }],
      // No country has this code.
      ['Zurich, ZZ', { name: 'Zurich', country: null }],
      ['x'.repeat(60), { name: 'x'.repeat(44), country: null }],
      ['  ', null],
    ])('the city %j', (city, expected) => {
      expect(parse({ stay: { city, nights: 3, certain: true } })?.fields.stay).toEqual({
        city: expected,
        nights: 3,
        certain: true,
      })
    })

    it.each([
      [1, 1, true],
      [366, 366, true],
      // None is printed: that is no doubt about the city.
      [0, null, true],
      [367, null, false],
      [-1, null, false],
      [1.5, null, false],
    ])('%d nights as %j', (nights, expected, certain) => {
      const stay = { city: 'Lisbon, PT', nights, certain: true }
      expect(parse({ stay })?.fields.stay).toEqual({
        city: { name: 'Lisbon', country: 'PT' },
        nights: expected,
        certain,
      })
    })

    const FLIGHT = {
      by: 'flight',
      from: 'GVA',
      to: 'New York, US',
      departure: '2027-02-15',
      booked: '2026-12-20',
      certain: true,
    }
    const READ = {
      by: 'flight',
      from: { name: 'GVA', country: null },
      to: { name: 'New York', country: 'US' },
      departsOn: '2027-02-15',
      bookedOn: '2026-12-20',
      certain: true,
    }
    it.each([
      ['a whole flight', {}, {}],
      ['a train', { by: 'train' }, { by: 'train' }],
      ['an invoice that names no booking', { booked: '' }, { bookedOn: null }],
      ['a zone ticket', { from: '', to: '' }, { from: null, to: null }],
      ['a doubt of the model', { certain: false }, { certain: false }],
      ['a day that does not exist', { departure: '2027-02-30' }, { departsOn: null, certain: false }],
      ['a day in words', { booked: '20 December' }, { bookedOn: null, certain: false }],
      ['a year of two digits', { booked: '0026-12-20' }, { bookedOn: null, certain: false }],
    ])('%s', (_, changes, expected) => {
      expect(parse({ journey: { ...FLIGHT, ...changes } })?.fields.journey).toEqual({ ...READ, ...expected })
    })

    it('no journey in what is none, whatever stands beside it', () => {
      expect(parse({ journey: { ...FLIGHT, by: 'none' } })?.fields).not.toHaveProperty('journey')
    })

    // The company has paid for the rest.
    it.each([
      ['a time that is a number', { time: 1942 }, {}],
      ['no time', { time: null }, {}],
      ['a stay that is a text', { stay: 'Zurich' }, {}],
      ['a stay that is null', { stay: null }, {}],
      ['a journey by boat', { journey: { ...FLIGHT, by: 'boat' } }, {}],
      ['a journey that is a list', { journey: [FLIGHT] }, {}],
      [
        'nights that are a text',
        { stay: { city: 'Zurich, CH', nights: 'three', certain: true } },
        { stay: { city: { name: 'Zurich', country: 'CH' }, nights: null, certain: true } },
      ],
      [
        'a stay without its certainty',
        { stay: { city: 'Zurich, CH', nights: 2 } },
        { stay: { city: { name: 'Zurich', country: 'CH' }, nights: 2, certain: false } },
      ],
      ['a destination that is null', { journey: { ...FLIGHT, to: null } }, { journey: { ...READ, to: null } }],
    ])('without losing the reading: %s', (_, changes, expected) => {
      expect(parse(changes)).toEqual({ isReceipt: true, fields: { ...FIELDS, ...expected } })
    })
  })

  it('tells a picture that is not a receipt', () => {
    expect(parse({ is_receipt: false })?.isReceipt).toBe(false)
  })

  // The company has paid for the answer: what is wrong beside the core costs that value only.
  describe('keeps the rest of a reading', () => {
    it.each(['fra', 'FR', 'French', '', 7])('whose language is %j', (language) => {
      expect(parse({ language })).toEqual({ isReceipt: true, fields: { ...FIELDS, language: null } })
    })

    it('whose texts are too long, and cuts them', () => {
      const merchant = { value: '山'.repeat(201), certain: true }
      const fields = parse({
        merchant,
        merchant_latin: 'a'.repeat(300),
        date_printed: '1'.repeat(61),
        taxes: { value: [{ label: 'T'.repeat(80), rate: '8.1', amount: '8.10' }], certain: true },
      })?.fields
      // No shop has a name that long.
      expect(fields?.merchant).toEqual({ value: '山'.repeat(200), certain: false })
      expect(fields?.merchantLatin).toBe('a'.repeat(200))
      expect(fields?.datePrinted).toBe('1'.repeat(60))
      expect(fields?.taxes).toEqual({ value: [{ label: 'T'.repeat(60), rate: 810, amount: 810 }], certain: true })
      expect(fields?.total).toEqual(FIELDS.total)
    })

    it('without cutting a character in two', () => {
      const merchant = { value: `${'a'.repeat(199)}🍜🍜`, certain: true }
      expect(parse({ merchant })?.fields.merchant.value).toBe('a'.repeat(199))
    })

    it('with one tax too many, and doubts the ten that it keeps', () => {
      const line = { label: 'TVA', rate: '8.1', amount: '0.10' }
      const taxes = parse({ taxes: { value: Array(11).fill(line), certain: true } })?.fields.taxes
      expect(taxes?.value).toHaveLength(10)
      expect(taxes?.certain).toBe(false)
      expect(parse({ taxes: { value: Array(10).fill(line), certain: true } })?.fields.taxes.certain).toBe(true)
    })

    it.each([
      ['a rate with its sign', { label: 'TVA', rate: '8.1%', amount: '8.10' }],
      ['a rate that is a number', { label: 'TVA', rate: 8.1, amount: '8.10' }],
      ['no rate', { label: 'TVA', amount: '8.10' }],
    ])('with %s, and doubts the tax', (_, line) => {
      expect(parse({ taxes: { value: [line], certain: true } })?.fields.taxes).toEqual({
        value: [{ label: 'TVA', rate: null, amount: 810 }],
        certain: false,
      })
    })

    it.each([
      ['a tax without an amount', { taxes: { value: [{ label: 'TVA', rate: '8.1' }], certain: true } }, 'taxes'],
      ['no taxes', { taxes: undefined }, 'taxes'],
      ['a tip with a comma', { tip: { value: '1,50', certain: true } }, 'tip'],
      ['a country in letters', { country: { value: 'Japan', certain: true } }, 'country'],
      ['a kind that is not in the list', { kind: { value: 'gifts', certain: true } }, 'kind'],
      ['a kind that is a list', { kind: { value: ['meal'], certain: true } }, 'kind'],
      ['no kind', { kind: undefined }, 'kind'],
      ['a tip without its certainty', { tip: { value: '1.50' } }, 'tip'],
    ] as const)('with %s', (_, changes, name) => {
      expect(parse(changes)).toEqual({
        isReceipt: true,
        fields: { ...FIELDS, [name]: { value: null, certain: false } },
      })
    })

    it('with a field that nobody asked for, which is dropped', () => {
      expect(parse({ run: 'rm', total: { value: '108.10', certain: true, note: 'x' } })?.fields).toEqual(FIELDS)
    })
  })

  it.each([
    ['a text that is not JSON', 'Here is the receipt: {'],
    ['a list', '[]'],
    ['nothing', 'null'],
    ['a missing answer to the first question', JSON.stringify({ ...ANSWER, is_receipt: undefined })],
    ['a missing total', JSON.stringify({ ...ANSWER, total: undefined })],
    ['a missing merchant', JSON.stringify({ ...ANSWER, merchant: undefined })],
    ['a total without its certainty', JSON.stringify({ ...ANSWER, total: { value: '108.10' } })],
    ['a day that does not exist', JSON.stringify({ ...ANSWER, date: { value: '2026-02-30', certain: true } })],
    ['a number instead of a text', JSON.stringify({ ...ANSWER, total: { value: 108.1, certain: true } })],
    ['an amount with a comma', JSON.stringify({ ...ANSWER, total: { value: '108,10', certain: true } })],
    ['an exponent', JSON.stringify({ ...ANSWER, total: { value: '1e9', certain: true } })],
    ['a currency symbol', JSON.stringify({ ...ANSWER, currency: { value: 'Fr.', certain: true } })],
  ])('refuses %s', (_, text) => {
    expect(parseAnswer(text)).toBeNull()
  })
})
