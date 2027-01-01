import { formatNumber, localeOf, type RegionalLocale } from '@reimbear/core'
import type { FormatterModule, TFunction } from 'i18next'

/** The values of texts that name a thing and count nothing: payment 1200 is not payment 1’200, nor 2026 2’026. */
const NAMES: readonly string[] = ['number', 'line', 'entry', 'first', 'last', 'year']

/** Writes the numbers that a text is given. Its `count` stays a number where the plural is chosen. */
export const numbersInTexts: FormatterModule = {
  type: 'formatter',
  init() {},
  add() {},
  addCached() {},
  format(value: unknown, _format, language = 'en', options = {}) {
    if (typeof value !== 'number' || NAMES.includes(options.interpolationkey)) return value as string
    // `withNumbers` gives it. A text that is taken from elsewhere is of no company.
    const locale: RegionalLocale = options.numbersIn ?? localeOf(language, null)
    return formatNumber(value, locale)
  },
}

/** The same `t`, whose texts have their numbers written as a locale writes them. `others` go with each text too. */
export function withNumbers(t: TFunction, locale: RegionalLocale, others: object = {}): TFunction {
  const texts = t as (key: string, options: object) => string
  const written = (key: string, options?: object) => texts(key, { numbersIn: locale, ...others, ...options })
  // `t` has properties of its own, which say its language and its texts.
  return Object.assign(written, t) as unknown as TFunction
}
