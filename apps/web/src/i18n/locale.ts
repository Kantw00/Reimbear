import {
  type AnyCountry,
  type DistanceUnit,
  isCountry,
  localeOf,
  type RegionalLocale,
  type TimeZone,
} from '@reimbear/core'
import { createContext, useContext, useMemo } from 'react'
import { useTranslation as useTexts } from 'react-i18next'
import { withNumbers } from './numbers.ts'
import { NO_RULES } from './taxWords.ts'

/** The country of the company that this tab works in, which the frame of the app gives. Null where none is known. */
export const CompanyCountry = createContext<AnyCountry | null>(null)

/** Its time zone, which decides what day it is there. Null where none is known. */
export const CompanyTimeZone = createContext<TimeZone | null>(null)

/** Asks the server again what the frame knows of the company, after one of these has changed. */
export const AskCompanyAgain = createContext<() => Promise<void>>(async () => {})

/** What it counts its distances in. */
export const CompanyDistanceUnit = createContext<DistanceUnit>('km')

/** What the company that this tab works in counts its distances in. */
export const useDistanceUnit = (): DistanceUnit => useContext(CompanyDistanceUnit)

/**
 * How numbers, amounts and days are written here: as in the country of the company, in the language of the interface.
 * Everything that is shown or read aloud takes it, and never the language alone.
 */
export function useLocale(): RegionalLocale {
  const { language } = useTexts().i18n
  return localeOf(language, useContext(CompanyCountry))
}

/**
 * The texts of the interface. The numbers in them are written as the locale of `useLocale` writes them, and the tax has
 * the name that it has where the company is.
 */
export function useTranslation() {
  const { t, i18n } = useTexts()
  const locale = useLocale()
  const country = useContext(CompanyCountry)
  const others = country === null || isCountry(country) ? undefined : NO_RULES
  return { t: useMemo(() => withNumbers(t, locale, others), [t, locale, others]), i18n }
}
