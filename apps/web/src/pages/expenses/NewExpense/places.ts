import { ANY_COUNTRY_CODES, currencyOf, type RegionalLocale } from '@reimbear/core'

type Named = { code: string; name: string }

/** Every country, by its name in the language. */
export function countriesIn(locale: RegionalLocale): Named[] {
  const names = new Intl.DisplayNames(locale, { type: 'region' })
  const { compare } = new Intl.Collator(locale)
  return ANY_COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
    compare(a.name, b.name),
  )
}

const PRINTED = [...new Set(ANY_COUNTRY_CODES.map(currencyOf).filter((code) => code !== null))].sort()

/** Every currency that a shop somewhere prints, by its code, or those of another list. */
export function currenciesIn(locale: RegionalLocale, codes: readonly string[] = PRINTED): Named[] {
  const names = new Intl.DisplayNames(locale, { type: 'currency' })
  return codes.map((code) => {
    const name = names.of(code)
    // A browser that does not know a new currency gives its code back.
    return { code, name: name === undefined || name === code ? code : `${code}, ${name}` }
  })
}
