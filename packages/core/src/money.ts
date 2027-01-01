import type { RegionalLocale } from './locale.ts'
import { figuresOf, formatNumber } from './numbers.ts'

/** A decimal number as a whole number and the count of its decimals: `0.75` is 75 with 2 decimals. */
export type Decimal = { digits: bigint; decimals: number }

/** Reads a decimal text such as `'0.75'`. It has no sign, no exponent and no separator other than the point. */
export function parseDecimal(text: string): Decimal {
  const [, whole, fraction = ''] = /^(\d+)(?:\.(\d+))?$/.exec(text) ?? []
  if (whole === undefined) throw new RangeError(`Not a decimal without a sign: ${JSON.stringify(text)}`)
  return { digits: BigInt(whole + fraction), decimals: fraction.length }
}

/** Reads a decimal text that may be negative, such as `'-462.60'`. */
export function parseSignedDecimal(text: string): Decimal {
  if (!text.startsWith('-')) return parseDecimal(text)
  const { digits, decimals } = parseDecimal(text.slice(1))
  return { digits: -digits, decimals }
}

/** Refuses a number that has a fraction, or that is too large for a number to hold exactly. */
export function assertWhole(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Not a whole number: ${name} is ${value}`)
}

/** A result as a number. Refuses one that is too large for a number to hold exactly. */
export function toNumber(value: bigint, name: string): number {
  const number = Number(value)
  assertWhole(number, name)
  return number
}

/** Divides by a positive number and rounds half away from zero. */
export function divideRounded(dividend: bigint, divisor: bigint): number {
  const half = dividend < 0n ? -divisor : divisor
  return toNumber((2n * dividend + half) / (2n * divisor), 'the result')
}

/**
 * The currencies of ISO 4217 by their number of decimals, from list one, published on 2026-09-17:
 * https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html
 *
 * This table is the only place of the product that knows them. `Intl` cannot be the source: for the forint and others,
 * runtimes disagree, and a stored amount would change its value from one to another. For the same reason, changing the
 * decimals of a currency here changes the value of the amounts already stored in it.
 *
 * The codes of the list that have no decimals are left out: metals, special drawing rights and codes for tests.
 */
const IN_FORCE: readonly (readonly [digits: number, currencies: string])[] = [
  [0, 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'],
  [
    2,
    `AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CNY COP
    COU CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR
    JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN
    NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL
    THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST XAD XCD XCG YER ZAR ZMW ZWG`,
  ],
  [3, 'BHD IQD JOD KWD LYD OMR TND'],
  [4, 'CLF UYW'],
]

/**
 * The currencies that ISO 4217 has withdrawn, from its list three of 2026-01-01, because old receipts exist. That list
 * gives no decimals: these are the ones that each code had in the standard while it was in force, as the currency table
 * of OpenJDK keeps them. The older codes that it lacks have those of the currency they stood for, or two.
 */
const WITHDRAWN: readonly (readonly [digits: number, currencies: string])[] = [
  [0, 'ADP BEC BEF BEL BYB BYR ESA ESB ESP GRD ITL LUC LUF LUL MGF PTE ROL TPE TRL'],
  [
    2,
    `AFA ALK ANG AOK AON AOR ARA ARP ARY ATS AYM AZM BAD BGJ BGK BGL BGN BOP BRB BRC BRE BRN BRR BUK CHC CSD CSJ CSK CUC
    CYP DDM DEM ECS ECV EEK FIM FRF GEK GHC GHP GNE GNS GQE GWE GWP HRD HRK IEP ILP ILR ISJ LAJ LSM LTL LTT LVL LVR MLF
    MRO MTL MTP MVQ MXP MZE MZM NIC NLG PEH PEI PES PLZ RHD ROK RUR SDD SDP SIT SKK SLL SRG STD SUR TJR TMM UAK UGS
    UGW USS UYN UYP VEB VEF VNC XEU YDD YUD YUM YUN ZAL ZMK ZRN ZRZ ZWC ZWD ZWL ZWN ZWR`,
  ],
]

const digitsIn = (list: typeof IN_FORCE) =>
  new Map(
    list.flatMap(([digits, currencies]) => currencies.split(/\s+/).map((currency) => [currency, digits] as const)),
  )

const DIGITS_IN_FORCE = digitsIn(IN_FORCE)
const DIGITS = new Map([...DIGITS_IN_FORCE, ...digitsIn(WITHDRAWN)])

/** Tells whether a code is that of a currency with amounts, in force or withdrawn. */
export function isCurrencyCode(code: string): boolean {
  return DIGITS.has(code)
}

/** The currencies of today by their code, the units of account of some countries among them, in the order of the codes. */
export const CURRENCIES_IN_FORCE: readonly string[] = [...DIGITS_IN_FORCE.keys()].sort()

/** Tells whether a code is that of a currency of today, in which a company can keep its accounts. */
export function isCurrencyInForce(code: string): boolean {
  return DIGITS_IN_FORCE.has(code)
}

/** How many decimals the amounts of a currency have in ISO 4217: 2 for the euro and the forint, 0 for the yen. */
export function minorDigits(currency: string): number {
  const digits = DIGITS.get(currency)
  if (digits === undefined) throw new RangeError(`Not the code of a currency: ${JSON.stringify(currency)}`)
  return digits
}

/** Thousands in groups of three, all with the same separator, which is not the one of the decimals. */
const GROUPED = /^(?<whole>[1-9]\d{0,2}(?<group>[.,' ])\d{3}(?:\k<group>\d{3})*)(?:(?!\k<group>)[.,](?<fraction>\d+))?$/
const UNGROUPED = /^(?<whole>\d+)(?:[.,](?<fraction>\d+))?$/

/**
 * Reads an amount that a person typed, in the writing of any of the four languages, into the smallest unit of the
 * currency. Returns null when the text is not an amount, or not one of this currency.
 */
export function parseAmount(text: string, currency: string): number | null {
  const digits = minorDigits(currency)
  const typed = text
    .trim()
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/’/g, "'")

  // `1.284` can be read both ways. It groups thousands, except where three decimals are what the currency has.
  const threeDigitsAreDecimals = digits >= 3 && /^\d+[.,]\d{3}$/.test(typed)
  const match = (threeDigitsAreDecimals ? null : GROUPED.exec(typed)) ?? UNGROUPED.exec(typed)
  const { whole, fraction = '' } = match?.groups ?? {}
  if (whole === undefined || fraction.length > digits) return null
  const amount = Number(whole.replace(/\D/g, '') + fraction.padEnd(digits, '0'))
  return Number.isSafeInteger(amount) ? amount : null
}

/** As a text, the amount is formatted exactly; divided into a number, a large one would lose its last digits. */
function exactly(amount: number, digits: number): Intl.StringNumericLiteral {
  assertWhole(amount, 'the amount')
  return `${amount}e-${digits}` as Intl.StringNumericLiteral
}

const asAmount = (currency: string, digits: number): Intl.NumberFormatOptions => ({
  style: 'currency',
  currency,
  currencyDisplay: 'code',
  minimumFractionDigits: digits,
  maximumFractionDigits: digits,
})

/** Writes an amount as a locale does, with the code of its currency. */
export function formatAmount(amount: number, currency: string, locale: RegionalLocale): string {
  const digits = minorDigits(currency)
  return formatNumber(exactly(amount, digits), locale, asAmount(currency, digits))
}

/**
 * Writes an amount without the code of its currency, for a column or a field that already says which one it is. The
 * marks are those of an amount: some countries have others for a number that is not money.
 */
export function formatFigures(
  amount: number,
  currency: string,
  locale: RegionalLocale,
  { grouped = true }: { grouped?: boolean } = {},
): string {
  const digits = minorDigits(currency)
  return figuresOf(exactly(amount, digits), locale, { ...asAmount(currency, digits), useGrouping: grouped })
}

/** Converts an amount. The rate is a decimal text: how many units of `to` one unit of `from` is worth. */
export function convert(amount: number, from: string, to: string, rate: string): number {
  assertWhole(amount, 'the amount')
  const { digits, decimals } = parseDecimal(rate)
  if (digits === 0n) throw new RangeError('A rate of exchange cannot be zero')
  return divideRounded(
    BigInt(amount) * digits * 10n ** BigInt(minorDigits(to)),
    10n ** BigInt(decimals + minorDigits(from)),
  )
}
