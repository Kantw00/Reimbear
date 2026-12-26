import { type Country, localeOf, type RegionalLocale } from '@reimbear/core'
import { createContext, useContext, useMemo } from 'react'
import { useTranslation as useTexts } from 'react-i18next'
import { withNumbers } from './numbers.ts'

/** The country of the company that this tab works in, which the frame of the app gives. Null where none is known. */
export const CompanyCountry = createContext<Country | null>(null)

/**
 * How numbers, amounts and days are written here: as in the country of the company, in the language of the interface.
 * Everything that is shown or read aloud takes it, and never the language alone.
 */
export function useLocale(): RegionalLocale {
  const { language } = useTexts().i18n
  return localeOf(language, useContext(CompanyCountry))
}

/** The texts of the interface. The numbers in them are written as the locale of `useLocale` writes them. */
export function useTranslation() {
  const { t, i18n } = useTexts()
  const locale = useLocale()
  return { t: useMemo(() => withNumbers(t, locale), [t, locale]), i18n }
}
