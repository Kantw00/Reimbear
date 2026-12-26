import { isCountryCode } from '@reimbear/core'
import { useMemo } from 'react'
import { useTranslation } from '../../../i18n/index.ts'

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const CODES = LETTERS.flatMap((first) => LETTERS.map((second) => first + second)).filter(isCountryCode)

/** The countries of the world, by their names in the language of the interface. */
export function useCountryNames() {
  const { language } = useTranslation().i18n
  return useMemo(() => {
    const names = new Intl.DisplayNames(language, { type: 'region' })
    const nameOf = (code: string) => (isCountryCode(code) ? (names.of(code) ?? code) : code)
    const { compare } = new Intl.Collator(language)
    const countries = CODES.map((code) => ({ code, name: nameOf(code) })).sort((a, b) => compare(a.name, b.name))
    return { countries, nameOf }
  }, [language])
}
