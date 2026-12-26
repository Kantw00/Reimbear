import type { RegionalLocale } from './locale.ts'

/** A number, or a decimal text, which keeps the digits that a number would lose. */
type Value = number | Intl.StringNumericLiteral

/**
 * The parts of a number, as the runtime writes it. Between the thousands stands ’ in Switzerland, in every language:
 * runtimes write the ' of a keyboard there, or a narrow space in French, and a page would differ from an email.
 */
function partsOf(value: Value, locale: RegionalLocale, options: Intl.NumberFormatOptions): Intl.NumberFormatPart[] {
  const parts = new Intl.NumberFormat(locale, options).formatToParts(value)
  if (!locale.endsWith('-CH')) return parts
  return parts.map((part) => (part.type === 'group' ? { ...part, value: '’' } : part))
}

const joined = (parts: readonly Intl.NumberFormatPart[]) => parts.map(({ value }) => value).join('')

/** Writes a number as a locale does. The options are those of `Intl.NumberFormat`. */
export function formatNumber(value: Value, locale: RegionalLocale, options: Intl.NumberFormatOptions = {}): string {
  return joined(partsOf(value, locale, options))
}

const FIGURES: readonly string[] = ['integer', 'group', 'decimal', 'fraction']

/** Writes an amount of money without its currency, and with a minus sign before it when it is negative. */
export function figuresOf(value: Value, locale: RegionalLocale, options: Intl.NumberFormatOptions): string {
  const parts = partsOf(value, locale, options)
  const sign = parts.some(({ type }) => type === 'minusSign') ? '-' : ''
  return sign + joined(parts.filter(({ type }) => FIGURES.includes(type)))
}

/** How many decimals a price has, or how many digits that count, for one that can be very small. */
type Digits = { least: number; most: number } | { significant: number }

const asPrice = (currency: string, digits: Digits): Intl.NumberFormatOptions => ({
  ...{ style: 'currency', currency, currencyDisplay: 'code' },
  ...('significant' in digits
    ? { maximumSignificantDigits: digits.significant }
    : { minimumFractionDigits: digits.least, maximumFractionDigits: digits.most }),
})

/**
 * Writes money that is not a whole number of the smallest unit, such as the price of a kilometre, from its decimal
 * text and without its currency. The marks are those of an amount, as `formatFigures` writes them.
 */
export function formatPrice(price: string, locale: RegionalLocale, digits: Digits): string {
  // Any currency would do: it is left out, and only says that this is money.
  return figuresOf(price as Intl.StringNumericLiteral, locale, asPrice('EUR', digits))
}

/** The same with the code of its currency, where an amount has it. A rate of exchange is such a price too. */
export function formatPriceIn(price: string, currency: string, locale: RegionalLocale, digits: Digits): string {
  return formatNumber(price as Intl.StringNumericLiteral, locale, asPrice(currency, digits))
}
