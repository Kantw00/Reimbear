import { describe, expect, test, vi } from 'vitest'
import {
  CURRENCIES,
  convert,
  formatAmount,
  formatFigures,
  isCurrencyCode,
  minorDigits,
  parseAmount,
  type RegionalLocale,
} from '../src/index.ts'

const NO_BREAK = '\u00a0'
const NARROW_NO_BREAK = '\u202f'

describe('minorDigits', () => {
  test.each([
    ['CHF', 2],
    ['EUR', 2],
    ['JPY', 0],
    ['KWD', 3],
    ['CLF', 4],
  ])('%s has %i decimals', (currency, digits) => {
    expect(minorDigits(currency)).toBe(digits)
  })

  test('the currencies of the countries that we cover have the decimals of ISO 4217', () => {
    expect(Object.fromEntries(CURRENCIES.map((currency) => [currency, minorDigits(currency)]))).toEqual({
      CHF: 2,
      CZK: 2,
      DKK: 2,
      EUR: 2,
      HUF: 2,
      PLN: 2,
      RON: 2,
      SEK: 2,
    })
  })

  // Runtimes give these the decimals of everyday use, which are fewer and change from one version to the next.
  test.each([
    ['ALL', 2],
    ['IDR', 2],
    ['IQD', 3],
    ['LBP', 2],
    ['MGA', 2],
  ])('%s has the %i decimals of ISO 4217, whatever the runtime answers', (currency, digits) => {
    expect(minorDigits(currency)).toBe(digits)
  })

  // Old receipts exist. The lev and the kuna gave way to the euro, and the leone, the ouguiya and the dobra to a new
  // unit with another code. Runtimes give the last three no decimals. The rouble of Belarus had none until 2016.
  test.each([
    ['BGN', 2],
    ['HRK', 2],
    ['SLL', 2],
    ['MRO', 2],
    ['STD', 2],
    ['BYR', 0],
    ['ITL', 0],
    ['ROL', 0],
  ])('%s, which is withdrawn, keeps its %i decimals', (currency, digits) => {
    expect(minorDigits(currency)).toBe(digits)
  })

  // Gold, the special drawing right, the code for tests and the one for no currency are in ISO 4217 without decimals.
  test.each(['ZZZ', 'ABC', 'XAU', 'XDR', 'XTS', 'XXX'])('%s has no amounts, and is refused', (currency) => {
    expect(() => minorDigits(currency)).toThrow(RangeError)
    expect(isCurrencyCode(currency)).toBe(false)
  })

  test('no answer depends on the runtime', () => {
    const format = vi.spyOn(Intl, 'NumberFormat').mockImplementation(() => {
      throw new Error('The runtime was asked')
    })
    try {
      expect(['HUF', 'SLL', 'JPY'].map(minorDigits)).toEqual([2, 2, 0])
      expect(() => minorDigits('ZZZ')).toThrow(RangeError)
    } finally {
      format.mockRestore()
    }
  })

  test.each(['', 'eur', 'EU', 'EURO', 'E1R', 'EUR\n', 'ÉUR'])('%j is not the code of a currency', (currency) => {
    expect(() => minorDigits(currency)).toThrow(RangeError)
    expect(isCurrencyCode(currency)).toBe(false)
  })

  test('the codes in force and the withdrawn ones are codes of currencies', () => {
    expect(['CHF', 'KWD', 'HRK'].map(isCurrencyCode)).toEqual([true, true, true])
  })
})

describe('parseAmount', () => {
  test.each([
    ['46', 4_600],
    ['46.5', 4_650],
    ['46.50', 4_650],
    ['46,50', 4_650],
    ['0.05', 5],
    ['0', 0],
    [' 46.50 ', 4_650],
    ['1284.25', 128_425],
    ['1’284.25', 128_425],
    ["1'284.25", 128_425],
    ['1 284,25', 128_425],
    [`1${NO_BREAK}284,25`, 128_425],
    [`1${NARROW_NO_BREAK}284,25`, 128_425],
    ['1.284,25', 128_425],
    ['1,284.25', 128_425],
    ['1,234,567.89', 123_456_789],
    ['1.234.567', 123_456_700],
  ])('%j is an amount in euros', (text, amount) => {
    expect(parseAmount(text, 'EUR')).toBe(amount)
  })

  test('one separator before exactly three digits groups thousands, unless the currency has three decimals', () => {
    expect(parseAmount('1.284', 'EUR')).toBe(128_400)
    expect(parseAmount('1,284', 'EUR')).toBe(128_400)
    expect(parseAmount('1.284', 'JPY')).toBe(1_284)
    expect(parseAmount('1.284', 'KWD')).toBe(1_284)
    expect(parseAmount('1,284', 'KWD')).toBe(1_284)
    expect(parseAmount("1'284", 'KWD')).toBe(1_284_000)
    expect(parseAmount('1.234.567', 'KWD')).toBe(1_234_567_000)
  })

  test('in forints, which have two decimals even though prices rarely show them', () => {
    expect(parseAmount('4650', 'HUF')).toBe(465_000)
    expect(parseAmount('4 650', 'HUF')).toBe(465_000)
    expect(parseAmount('4.650', 'HUF')).toBe(465_000)
    expect(parseAmount('4650,50', 'HUF')).toBe(465_050)
    expect(parseAmount('4650,505', 'HUF')).toBeNull()
  })

  test.each([
    ['1284.505', 'JPY'],
    ['46.5', 'JPY'],
    ['1284.250', 'EUR'],
    ['0.284', 'EUR'],
    ['1.284,255', 'EUR'],
    ['1.2345', 'KWD'],
  ])('%j has more decimals than %s', (text, currency) => {
    expect(parseAmount(text, currency)).toBeNull()
  })

  test.each([
    '',
    ' ',
    '-46.50',
    '+46.50',
    '46.50 CHF',
    'abc',
    '1e3',
    '.50',
    '46.',
    '12 34',
    '1284 567',
    '1.284.25',
    '1,28,425',
    '1 284.567,25',
    "1'284 567",
    '٤٦',
  ])('%j is not an amount', (text) => {
    expect(parseAmount(text, 'EUR')).toBeNull()
  })

  test('an amount that a number cannot hold exactly is refused', () => {
    expect(parseAmount('90071992547409.91', 'EUR')).toBe(Number.MAX_SAFE_INTEGER)
    expect(parseAmount('90071992547409.92', 'EUR')).toBeNull()
    expect(parseAmount('9'.repeat(400), 'EUR')).toBeNull()
  })

  test('a currency that is not a code is an error of the caller, not of the person who types', () => {
    expect(() => parseAmount('46.50', 'eur')).toThrow(RangeError)
  })
})

/** Spaces as they are typed: runtimes do not agree on which of them they write. */
const plain = (text: string) => text.replace(/\s/g, ' ')

describe('formatAmount', () => {
  test.each<[RegionalLocale, string]>([
    ['en-GB', 'CHF 12,842.50'],
    ['en-CH', 'CHF 12’842.50'],
    ['fr-FR', '12 842,50 CHF'],
    ['fr-BE', '12 842,50 CHF'],
    ['fr-LU', '12.842,50 CHF'],
    ['fr-CH', '12’842.50 CHF'],
    ['de-DE', '12.842,50 CHF'],
    ['de-AT', 'CHF 12.842,50'],
    ['de-CH', 'CHF 12’842.50'],
    ['it-IT', '12.842,50 CHF'],
    ['it-CH', 'CHF 12’842.50'],
  ])('in %s', (locale, text) => {
    expect(plain(formatAmount(1_284_250, 'CHF', locale))).toBe(text)
  })

  test('with the decimals of the currency', () => {
    expect(plain(formatAmount(1_284, 'JPY', 'en-GB'))).toBe('JPY 1,284')
    expect(plain(formatAmount(1_284, 'KWD', 'en-GB'))).toBe('KWD 1.284')
    expect(plain(formatAmount(465_000, 'HUF', 'en-GB'))).toBe('HUF 4,650.00')
    expect(plain(formatAmount(465_050, 'HUF', 'fr-FR'))).toBe('4 650,50 HUF')
    expect(plain(formatAmount(1_284, 'IQD', 'en-GB'))).toBe('IQD 1.284')
    expect(plain(formatAmount(5, 'EUR', 'en-GB'))).toBe('EUR 0.05')
    expect(plain(formatAmount(-4_650, 'EUR', 'en-GB'))).toBe('-EUR 46.50')
  })

  test('without losing a digit of the largest amount', () => {
    expect(plain(formatAmount(Number.MAX_SAFE_INTEGER, 'EUR', 'en-GB'))).toBe('EUR 90,071,992,547,409.91')
  })

  test('refuses an amount that is not whole', () => {
    expect(() => formatAmount(46.5, 'EUR', 'en-GB')).toThrow(RangeError)
  })
})

describe('formatFigures', () => {
  test.each<[RegionalLocale, string, string]>([
    ['en-GB', '12,842.50', '-46.50'],
    ['fr-FR', '12 842,50', '-46,50'],
    // As in an amount with its currency: other numbers have a comma in French-speaking Switzerland.
    ['fr-CH', '12’842.50', '-46.50'],
    ['de-AT', '12.842,50', '-46,50'],
    ['de-CH', '12’842.50', '-46.50'],
    ['it-IT', '12.842,50', '-46,50'],
  ])('in %s', (locale, positive, negative) => {
    expect(plain(formatFigures(1_284_250, 'CHF', locale))).toBe(positive)
    expect(plain(formatFigures(-4_650, 'CHF', locale))).toBe(negative)
  })

  test('without groups, as a person types it', () => {
    expect(formatFigures(1_284_250, 'CHF', 'de-CH', { grouped: false })).toBe('12842.50')
    expect(formatFigures(1_284_250, 'CHF', 'de-DE', { grouped: false })).toBe('12842,50')
    expect(formatFigures(1_284, 'JPY', 'de-DE', { grouped: false })).toBe('1284')
  })

  test('is read back as the same amount', () => {
    for (const locale of ['en-GB', 'fr-FR', 'fr-CH', 'de-AT', 'de-CH', 'it-IT'] as const) {
      expect(parseAmount(formatFigures(1_284_250, 'CHF', locale), 'CHF')).toBe(1_284_250)
    }
  })

  test('refuses an amount that is not whole', () => {
    expect(() => formatFigures(46.5, 'EUR', 'en-GB')).toThrow(RangeError)
  })
})

describe('convert', () => {
  test('multiplies by the rate', () => {
    expect(convert(10_000, 'EUR', 'CHF', '0.9412')).toBe(9_412)
    expect(convert(10_000, 'EUR', 'CHF', '1')).toBe(10_000)
  })

  test('between currencies with different numbers of decimals', () => {
    // 1000 yen at 0.0055 are 5.50 francs; 1 franc at 181.4 is 181.4 yen; 12.345 dinars at 2.85 are 35.18325 euros.
    expect(convert(1_000, 'JPY', 'CHF', '0.0055')).toBe(550)
    expect(convert(100, 'CHF', 'JPY', '181.4')).toBe(181)
    expect(convert(12_345, 'KWD', 'EUR', '2.85')).toBe(3_518)
    // 46.50 euros at 400.25 are 18,611.625 forints.
    expect(convert(4_650, 'EUR', 'HUF', '400.25')).toBe(1_861_163)
  })

  test('rounds half away from zero, where floating point would fall below the half', () => {
    expect(convert(100, 'EUR', 'CHF', '1.005')).toBe(101)
    expect(convert(-100, 'EUR', 'CHF', '1.005')).toBe(-101)
  })

  test.each(['', '0', '0.000', '-1.2', '+1.2', '1,2', '.5', '1.', '1e3', ' 1.2', 'NaN', 'Infinity'])(
    'refuses the rate %j',
    (rate) => {
      expect(() => convert(100, 'EUR', 'CHF', rate)).toThrow(RangeError)
    },
  )

  test('refuses an amount that is not whole and a result that a number cannot hold exactly', () => {
    expect(() => convert(1.5, 'EUR', 'CHF', '1')).toThrow(RangeError)
    expect(() => convert(Number.MAX_SAFE_INTEGER, 'EUR', 'CHF', '1.1')).toThrow(RangeError)
  })
})
