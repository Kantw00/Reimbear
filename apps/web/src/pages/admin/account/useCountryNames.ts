import { isCountryCode } from '@reimbear/core'
import { useMemo } from 'react'
import { useLocale } from '../../../i18n/index.ts'

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const CODES = LETTERS.flatMap((first) => LETTERS.map((second) => first + second)).filter(isCountryCode)

/** The countries of the world, by their names in the language of the interface. */
export function useCountryNames() {
  const locale = useLocale()
  return useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: 'region' })
    const nameOf = (code: string) => (isCountryCode(code) ? (names.of(code) ?? code) : code)
    const { compare } = new Intl.Collator(locale)
    const countries = CODES.map((code) => ({ code, name: nameOf(code) })).sort((a, b) => compare(a.name, b.name))
    return { countries, nameOf }
  }, [locale])
}
