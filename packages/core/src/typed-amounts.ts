import type { AnyCountry } from './country-codes.ts'
import { minorDigits } from './money.ts'

/**
 * What a text can mean that has one mark before three digits, in a currency with three decimals: `1,284` in dinars. Or
 * that ends with a letter which is a sign of the currency and counts thousands as well: `12k` in kwachas.
 */
export type TwoAmounts = {
  /** The mark is that of the decimals: one dinar and 284 thousandths. The letter is the sign: 12 kwachas. */
  decimals: number
  /** The mark groups thousands: 1284 dinars. The letter counts them: 12,000 kwachas. */
  thousands: number
}

type Reading = {
  /** The country of the company, which can group digits in its own way. */
  country?: AnyCountry | null
  /** Reads an amount below zero too. Without it, such a text is no amount: no field takes one. */
  signed?: boolean
}

/** Thousands in groups of three, all with the same separator, which is not the one of the decimals. */
const GROUPED = /^(?<whole>[1-9]\d{0,2}(?<group>[.,' ])\d{3}(?:\k<group>\d{3})*)(?:(?!\k<group>)[.,](?<fraction>\d+))?$/
const UNGROUPED = /^(?<whole>\d+)(?:[.,](?<fraction>\d+))?$/
/** Lakhs and crores: groups of two before the last one, which has three. */
const IN_LAKHS = /^(?<whole>[1-9]\d?(?:,\d{2})+,\d{3})(?:\.(?<fraction>\d+))?$/
const ONE_MARK = /^(?<whole>[1-9]\d{0,2})[.,](?<three>\d{3})$/

/**
 * Where numbers are written in lakhs, by the patterns `#,##,##0` of CLDR 49: en-IN and hi-IN, bn-BD, ne-NP, dz-BT, and
 * ta-LK, there for numbers that are not money. No locale of Pakistan has one.
 */
const LAKH_COUNTRIES: readonly string[] = ['IN', 'BD', 'NP', 'BT', 'LK']
const LAKH_CURRENCIES: readonly string[] = ['INR', 'BDT', 'NPR', 'BTN', 'LKR']

/** What the runtimes write differs by language: a sum in Australian dollars has `A$`, `AU$` or `$AU`. */
const SIGN_LANGUAGES = ['en', 'en-GB', 'de', 'fr', 'it']

/** Signs that people write and the runtimes do not know, beside those that they do. */
const MORE_SIGNS: Record<string, readonly string[]> = {
  BHD: ['BD'],
  CAD: ['C$'],
  CHF: ['Fr', 'SFr'],
  CNY: ['元'],
  INR: ['Rs'],
  JOD: ['JD'],
  JPY: ['円'],
  KWD: ['KD'],
  LKR: ['Rs'],
  NPR: ['Rs'],
  PKR: ['Rs'],
  TND: ['DT'],
  USD: ['US$'],
  XAF: ['F CFA'],
}

/** Signs that count as well, by how much: twelve thousand is written 12K, and twelve lakhs 12L where they are counted. */
const COUNTING: Record<string, number> = { k: 1_000 }
const COUNTING_LAKHS: Record<string, number> = { ...COUNTING, l: 100_000 }

const SPACES = /\p{Zs}/gu

const known = new Map<string, readonly string[]>()

/** The code of a currency and its signs, in small letters, the longest first. Another currency can share a sign. */
function signsOf(currency: string): readonly string[] {
  const found = known.get(currency)
  if (found) return found
  const written = SIGN_LANGUAGES.flatMap((language) =>
    (['symbol', 'narrowSymbol'] as const).flatMap((currencyDisplay) =>
      new Intl.NumberFormat(language, { style: 'currency', currency, currencyDisplay })
        .formatToParts(1)
        .flatMap(({ type, value }) => (type === 'currency' ? [value.replace(SPACES, ' ')] : [])),
    ),
  )
  const signs = [...written, ...(MORE_SIGNS[currency] ?? [])].flatMap((sign) =>
    // An abbreviation has a point or not: `Fr.`, `kr.`
    /\p{L}$/u.test(sign) && sign !== currency ? [sign, `${sign}.`] : [sign],
  )
  const all = [...new Set([currency, ...signs].map((sign) => sign.toLowerCase()))].sort((a, b) => b.length - a.length)
  known.set(currency, all)
  return all
}

/**
 * Takes away the code or a sign of this currency, before or behind the figures. That of another one stays. `behind` is
 * the sign that stood behind them, in small letters and without its point.
 */
function withoutCurrency(text: string, currency: string): { bare: string; behind: string } {
  const small = text.toLowerCase()
  const signs = signsOf(currency)
  const before = signs.find((sign) => small.startsWith(sign))
  if (before !== undefined) return { bare: text.slice(before.length).trim(), behind: '' }
  const behind = signs.find((sign) => small.endsWith(sign)) ?? ''
  return { bare: text.slice(0, text.length - behind.length).trim(), behind: behind.replace(/\.$/, '') }
}

const MINUS = /^[-−–]\s*/

/**
 * Reads an amount that a person typed, in the writing of any of the four languages, into the smallest unit of the
 * currency. Returns null when the text is not an amount, or not one of this currency.
 *
 * In a currency with three decimals, a text such as `1,284` or `12.500` can be read in two ways that are a thousand
 * times apart. The same is true of `12k` where K is a sign of the currency. Both are returned then, and only the person
 * who typed it can say which one is meant.
 */
export function parseAmount(
  text: string,
  currency: string,
  { country = null, signed = false }: Reading = {},
): number | TwoAmounts | null {
  const digits = minorDigits(currency)
  const typed = text
    .trim()
    // The full width of Japanese keyboards.
    .replace(/[\uff01-\uff5e]/g, (wide) => String.fromCharCode(wide.charCodeAt(0) - 0xfee0))
    .replaceAll('￥', '¥')
    .replace(SPACES, ' ')
    .replace(/[’‘ʼ´`′]/g, "'")
  // The minus stands before the currency or behind it: `-EUR 46.50`, `CHF-46.50`.
  const unsigned = typed.replace(MINUS, '')
  const { bare, behind } = withoutCurrency(unsigned, currency)
  const figures = unsigned === typed ? bare.replace(MINUS, '') : bare
  const isNegative = unsigned !== typed || figures !== bare
  if (isNegative && !signed) return null

  const hasLakhs = LAKH_CURRENCIES.includes(currency) || LAKH_COUNTRIES.includes(country ?? '')
  const read = counted(readFigures(figures, digits, hasLakhs), (hasLakhs ? COUNTING_LAKHS : COUNTING)[behind])
  if (!isNegative || read === null) return read
  if (typeof read === 'number') return 0 - read
  return { decimals: -read.decimals, thousands: -read.thousands }
}

/** The two meanings of an amount with a sign behind it that counts so many, if it does. */
function counted(read: number | TwoAmounts | null, times: number | undefined): number | TwoAmounts | null {
  if (times === undefined || read === null || read === 0) return read
  // Three meanings or more are too many to ask about.
  if (isTwoAmounts(read) || !Number.isSafeInteger(read * times)) return null
  return { decimals: read, thousands: read * times }
}

function readFigures(figures: string, digits: number, hasLakhs: boolean): number | TwoAmounts | null {
  // `12.-` in Switzerland, `12,-` elsewhere and `12/-` in India: the decimals are said to be none.
  const whole = figures.replace(/(?:[.,][-–—]{1,2}|\/[-–—])$/, '')
  const isWhole = whole !== figures

  // `1.284` can be read both ways. It groups thousands, except where three decimals are what the currency can have.
  const { whole: units, three } = (digits >= 3 && !isWhole && ONE_MARK.exec(figures)?.groups) || {}
  if (units !== undefined && three !== undefined) {
    const [decimals, thousands] = [amountOf(units, three, digits), amountOf(units + three, '', digits)]
    return decimals === null || thousands === null ? null : { decimals, thousands }
  }
  const match = GROUPED.exec(whole) ?? (hasLakhs ? IN_LAKHS.exec(whole) : null) ?? UNGROUPED.exec(whole)
  const { whole: integer, fraction = '' } = match?.groups ?? {}
  return integer === undefined || (isWhole && fraction !== '') ? null : amountOf(integer, fraction, digits)
}

function amountOf(whole: string, fraction: string, digits: number): number | null {
  if (fraction.length > digits) return null
  const amount = Number(whole.replace(/\D/g, '') + fraction.padEnd(digits, '0'))
  return Number.isSafeInteger(amount) ? amount : null
}

/** Whether what was typed can mean two amounts, so that the person has to say which. */
export const isTwoAmounts = (read: number | string | TwoAmounts | null): read is TwoAmounts =>
  read !== null && typeof read === 'object'

/**
 * Reads an amount that a program wrote, such as `1.284` or `-46.50`: the point is always that of the decimals. Returns
 * null when it is not written so, or has more decimals than the currency.
 */
export function parsePlainAmount(text: string, currency: string): number | null {
  const digits = minorDigits(currency)
  const [, minus, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text) ?? []
  const amount = whole === undefined ? null : amountOf(whole, fraction, digits)
  return amount !== null && minus === '-' ? 0 - amount : amount
}

/** Writes an amount so that `parsePlainAmount` reads it, with every decimal of its currency: `1.284`. */
export function plainAmount(amount: number, currency: string): string {
  const digits = minorDigits(currency)
  const figures = String(Math.abs(amount)).padStart(digits + 1, '0')
  const text = digits === 0 ? figures : `${figures.slice(0, -digits)}.${figures.slice(-digits)}`
  return amount < 0 ? `-${text}` : text
}
