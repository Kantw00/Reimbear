import { describe, expect, test } from 'vitest'
import {
  type AnyCountry,
  formatAmount,
  formatFigures,
  isCurrencyInForce,
  isTwoAmounts,
  minorDigits,
  parseAmount,
  parsePlainAmount,
  plainAmount,
  type RegionalLocale,
} from '../src/index.ts'

/** Every currency in force, by its code. */
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const IN_FORCE = LETTERS.flatMap((a) => LETTERS.flatMap((b) => LETTERS.map((c) => a + b + c))).filter(isCurrencyInForce)

describe('a text that can mean two amounts', () => {
  test.each([
    ['1,284', 'KWD', 1_284, 1_284_000],
    ['1.284', 'KWD', 1_284, 1_284_000],
    ['12.500', 'TND', 12_500, 12_500_000],
    ['12,500', 'TND', 12_500, 12_500_000],
    ['999,000', 'BHD', 999_000, 999_000_000],
    ['KWD 1.284', 'KWD', 1_284, 1_284_000],
    ['KD 1.284', 'KWD', 1_284, 1_284_000],
    ['1.284 KD', 'KWD', 1_284, 1_284_000],
    ['12,500 DT', 'TND', 12_500, 12_500_000],
    // The unit of account of Chile has four decimals, so three are possible too.
    ['1,284', 'CLF', 12_840, 12_840_000],
  ])('%j in %s has both of them', (text, currency, decimals, thousands) => {
    const read = parseAmount(text, currency)
    expect(read).toEqual({ decimals, thousands })
    expect(isTwoAmounts(read)).toBe(true)
  })

  test.each([
    ['1284', 1_284_000],
    ['1,284.000', 1_284_000],
    ['1.284,000', 1_284_000],
    ['1 284', 1_284_000],
    ["1'284", 1_284_000],
    ['1,284.-', 1_284_000],
    ['1284,505', 1_284_505],
    ['0,284', 284],
    ['12.50', 12_500],
    ['1,234,567', 1_234_567_000],
  ])('%j in dinars has only one', (text, amount) => {
    expect(parseAmount(text, 'KWD')).toBe(amount)
  })

  test('one of them can be below zero', () => {
    expect(parseAmount('-1,284', 'KWD', { signed: true })).toEqual({ decimals: -1_284, thousands: -1_284_000 })
  })
})

describe('a letter behind the figures that is a sign of the currency and also counts thousands', () => {
  // The kwacha of Zambia and the kyat of Burma both have K.
  test.each(['ZMW', 'MMK'])('has both meanings in %s', (currency) => {
    const both = { decimals: 1_200, thousands: 1_200_000 }
    for (const text of ['12k', '12K', '12 k', '12 K', '12 K.', '12\u00a0K', '１２Ｋ']) {
      expect(parseAmount(text, currency), text).toEqual(both)
    }
    expect(parseAmount('12.5k', currency)).toEqual({ decimals: 1_250, thousands: 1_250_000 })
    expect(parseAmount('1,284 K', currency)).toEqual({ decimals: 128_400, thousands: 128_400_000 })
    expect(parseAmount('-12k', currency, { signed: true })).toEqual({ decimals: -1_200, thousands: -1_200_000 })
  })

  test('has one in front of the figures, and so has a longer sign behind them', () => {
    for (const text of ['K12.50', 'K 12.50', '12.50 ZMW', '12.50 ZK', '12.50 Kw']) {
      expect(parseAmount(text, 'ZMW'), text).toBe(1_250)
    }
    expect(parseAmount('12,50 Kč', 'CZK')).toBe(1_250)
    expect(parseAmount('12,50 kr', 'SEK')).toBe(1_250)
    expect(parseAmount('0k', 'ZMW')).toBe(0)
  })

  test('is no amount where it is no sign, twice, or beyond what can be counted', () => {
    for (const currency of ['EUR', 'USD', 'CZK', 'SEK', 'KWD', 'JPY']) expect(parseAmount('12k', currency)).toBeNull()
    for (const text of ['K12k', '12kk', '12k ZMW', '1.2345k', '90071992547409k', 'k']) {
      expect(parseAmount(text, 'ZMW'), text).toBeNull()
    }
  })

  // The leu of Romania and the lempira of Honduras have L, and India writes 12L for twelve lakhs.
  test.each(['RON', 'HNL'])('L means lakhs too for a company that counts in them, in %s', (currency) => {
    expect(parseAmount('12 L', currency)).toBe(1_200)
    expect(parseAmount('12L', currency, { country: 'IN' })).toEqual({ decimals: 1_200, thousands: 120_000_000 })
    expect(parseAmount('L12', currency, { country: 'IN' })).toBe(1_200)
    expect(parseAmount('12L', 'INR', { country: 'IN' })).toBeNull()
  })

  test('is found in no other currency: whoever adds a sign of one letter decides on it here', () => {
    const readBehind = LETTERS.flatMap((letter) => {
      const read = IN_FORCE.filter((currency) => parseAmount(`12${letter}`, currency) !== null)
      return read.length === 0 ? [] : [`${letter}: ${read.join(' ')}`]
    })
    expect(readBehind).toEqual(['K: MMK ZMW', 'L: HNL RON', 'P: BWP', 'Q: GTQ', 'R: ZAR'])
  })
})

describe('lakhs and crores', () => {
  test.each(['INR', 'BDT', 'NPR', 'BTN', 'LKR'])('are read in %s', (currency) => {
    expect(parseAmount('1,23,456.00', currency)).toBe(12_345_600)
    expect(parseAmount('1,23,456', currency)).toBe(12_345_600)
    expect(parseAmount('12,34,567.89', currency)).toBe(123_456_789)
    expect(parseAmount('1,23,45,678', currency)).toBe(1_234_567_800)
    // Groups of three stay what they are.
    expect(parseAmount('1,234,567.89', currency)).toBe(123_456_789)
  })

  test.each<AnyCountry>(['IN', 'BD', 'NP', 'BT', 'LK'])('are read for a company in %s in every currency', (country) => {
    expect(parseAmount('1,23,456.50', 'USD', { country })).toBe(12_345_650)
    expect(parseAmount('1,23,456.505', 'KWD', { country })).toBe(123_456_505)
  })

  test('are refused elsewhere', () => {
    expect(parseAmount('1,23,456.00', 'EUR')).toBeNull()
    expect(parseAmount('1,23,456.00', 'USD', { country: 'US' })).toBeNull()
    expect(parseAmount('1,28,4', 'EUR')).toBeNull()
  })

  test.each(['1,28,4', '1,2,345', '123,45,678', '1.23.456', '1,23,456,78', '0,12,345', '1,23,456,789'])(
    '%j is none of them',
    (text) => {
      expect(parseAmount(text, 'INR')).toBeNull()
    },
  )
})

describe('the currency beside the figures', () => {
  test.each([
    ['12,50 €', 'EUR', 1_250],
    ['€12.50', 'EUR', 1_250],
    ['EUR 12.50', 'EUR', 1_250],
    ['eur12.50', 'EUR', 1_250],
    ['12.50 CHF', 'CHF', 1_250],
    ['Fr. 12.50', 'CHF', 1_250],
    ['SFr. 12.50', 'CHF', 1_250],
    ['$1,284.50', 'USD', 128_450],
    ['US$1,284.50', 'USD', 128_450],
    ['$12.50', 'CAD', 1_250],
    ['₹1,23,456.00', 'INR', 12_345_600],
    ['Rs. 1,23,456', 'INR', 12_345_600],
    ['¥1,284', 'JPY', 1_284],
    ['1,284円', 'JPY', 1_284],
    ['￥１，２８４', 'JPY', 1_284],
    ['12,50 kr.', 'DKK', 1_250],
    ['12,50 zł', 'PLN', 1_250],
    ['C$12.50', 'CAD', 1_250],
    ['AU$12.50', 'AUD', 1_250],
    ['JP¥1,284', 'JPY', 1_284],
    ['12 500 F CFA', 'XOF', 12_500],
    ['12 500 FCFA', 'XAF', 12_500],
    ['KD 12.50', 'KWD', 12_500],
  ])('%j is an amount in %s', (text, currency, amount) => {
    expect(parseAmount(text, currency)).toBe(amount)
  })

  test.each([
    ['€12.50', 'CHF'],
    ['12.50 USD', 'EUR'],
    ['£12.50', 'EUR'],
    ['$12.50', 'EUR'],
    ['¥1,284', 'USD'],
    ['C$12.50', 'USD'],
    ['KD 12.50', 'BHD'],
    ['EUR', 'EUR'],
    ['EUR EUR 12', 'EUR'],
    ['12 EUR 50', 'EUR'],
  ])('%j is none in %s', (text, currency) => {
    expect(parseAmount(text, currency)).toBeNull()
  })
})

test.each(['en-GB', 'en-CH', 'de-DE', 'de-CH', 'fr-FR', 'fr-CH', 'it-IT', 'it-CH'])(
  'the signs that a program in %s writes are known',
  (locale) => {
    const unknown: string[] = []
    for (const currency of IN_FORCE) {
      for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
        // Without decimals, which are not what this is about.
        const style = { style: 'currency', currency, currencyDisplay, minimumFractionDigits: 0 } as const
        const text = new Intl.NumberFormat(locale, style).format(50)
        const read = parseAmount(text, currency)
        // `50 K` in kwachas can be fifty thousand too, so it is asked about.
        const amount = isTwoAmounts(read) && text.endsWith('K') ? read.decimals : read
        if (amount !== 50 * 10 ** minorDigits(currency)) unknown.push(`${text} (${currency})`)
      }
    }
    expect(unknown).toEqual([])
  },
)

describe('other marks that people write', () => {
  test.each([
    ['12.-', 1_200],
    ['12.—', 1_200],
    ['12.–', 1_200],
    ['12,-', 1_200],
    ["1'284.-", 128_400],
    ['CHF 12.-', 1_200],
    ['1`284.50', 128_450],
    ['1´284.50', 128_450],
    ['1ʼ284.50', 128_450],
    ['1‘284.50', 128_450],
    ['1\u2009284,50', 128_450],
    ['1\u2007284,50', 128_450],
  ])('%j', (text, amount) => {
    expect(parseAmount(text, 'CHF')).toBe(amount)
  })

  // The usual ending on the bills of India.
  test.each([
    ['1,23,456/-', 12_345_600],
    ['₹1,23,456/-', 12_345_600],
    ['Rs 500/-', 50_000],
    ['Rs. 500/- ', 50_000],
  ])('%j in rupees', (text, amount) => {
    expect(parseAmount(text, 'INR')).toBe(amount)
  })

  test.each(['12.5.-', '12.50.-', '12/', '/-', '12/5', '.-', '-.-', '--12', '12-'])('%j is no amount', (text) => {
    expect(parseAmount(text, 'CHF', { signed: true })).toBeNull()
  })
})

test('an amount below zero is read only where it is asked for', () => {
  for (const text of ['-46.50', '−46.50', '-EUR 46.50', 'EUR-46.50', '-46,50 €']) {
    expect(parseAmount(text, 'EUR'), text).toBeNull()
    expect(parseAmount(text, 'EUR', { signed: true }), text).toBe(-4_650)
  }
  expect(parseAmount('-0', 'EUR', { signed: true })).toBe(0)
})

/** From nothing to thirteen digits, with each place where a group begins. */
const AMOUNTS = [
  0, 5, 50, 284, 999, 1_000, 1_284, 12_500, 99_999, 100_000, 128_450, 999_000, 1_284_000, 1_234_567,
].concat([12_345_678, 123_456_789, 1_234_567_800, 12_345_678_901, 999_999_999_999, 9_876_543_210_123])

// The last four are not offered yet.
test.each([
  ...['de-DE', 'de-AT', 'de-CH', 'en-GB', 'en-CH', 'fr-FR', 'fr-BE', 'fr-CH', 'fr-LU', 'it-IT', 'it-CH'],
  ...['en-US', 'en-CA', 'en-IN', 'fr-CA'],
])('what is written in %s can be typed back, in every currency', (name) => {
  const locale = name as RegionalLocale
  const country = name.slice(3) as AnyCountry
  expect(IN_FORCE).toHaveLength(165)
  const wrong: string[] = []
  for (const currency of IN_FORCE) {
    for (const amount of AMOUNTS.flatMap((positive) => (positive === 0 ? [0] : [positive, -positive]))) {
      for (const text of [
        formatAmount(amount, currency, locale),
        formatFigures(amount, currency, locale),
        formatFigures(amount, currency, locale, { grouped: false }),
      ]) {
        const read = parseAmount(text, currency, { country, signed: true })
        // With three decimals the person is asked, and this amount is one of the two.
        const isAsked = minorDigits(currency) >= 3 && isTwoAmounts(read) && read.decimals === amount
        if (read !== amount && !isAsked) wrong.push(`${text} (${amount} ${currency})`)
      }
    }
  }
  expect(wrong).toEqual([])
})

describe('an amount as a program writes it', () => {
  test.each([
    ['1.284', 'KWD', 1_284],
    ['12.500', 'TND', 12_500],
    ['46.50', 'EUR', 4_650],
    ['-46.50', 'EUR', -4_650],
    ['1284', 'JPY', 1_284],
  ])('%j in %s has one meaning', (text, currency, amount) => {
    expect(parsePlainAmount(text, currency)).toBe(amount)
    expect(plainAmount(amount, currency)).toBe(text)
  })

  test('the point never groups thousands, and nothing else is a mark', () => {
    for (const text of ['1.284', '1,28', '1 284', '', 'EUR 1', '1.', '90071992547409.92']) {
      expect(parsePlainAmount(text, 'EUR'), text).toBeNull()
    }
  })

  test('small amounts have their zeros', () => {
    expect(plainAmount(5, 'KWD')).toBe('0.005')
    expect(plainAmount(0, 'EUR')).toBe('0.00')
  })
})
