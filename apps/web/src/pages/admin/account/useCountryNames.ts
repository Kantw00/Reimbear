import { ANY_COUNTRY_CODES, isAnyCountry } from '@reimbear/core'
import { useMemo } from 'react'
import { useLocale } from '../../../i18n/index.ts'

/** The countries of the world and Kosovo, by their names in the language of the interface. */
export function useCountryNames() {
  const locale = useLocale()
  return useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: 'region' })
    const nameOf = (code: string) => (isAnyCountry(code) ? (names.of(code) ?? code) : code)
    const { compare } = new Intl.Collator(locale)
    const countries = ANY_COUNTRY_CODES.map((code) => ({ code, name: nameOf(code) })).sort((a, b) =>
      compare(a.name, b.name),
    )
    return { countries, nameOf }
  }, [locale])
}
