import { TIME_ZONES } from '@reimbear/core'
import { useMemo } from 'react'
import { useCompanyCountry } from '../../api/useCompanyCountry.ts'
import { isLanguage, useTranslation } from '../../i18n/index.ts'

/** The English of the app is British: a date reads "12 March 2026". */
const TAGS = { en: 'en-GB', fr: 'fr', de: 'de', it: 'it' }

/**
 * Dates and names as the language of the interface writes them. Times are those of the device: for what is of the
 * company and not of the person, use `useCompanyFormats`.
 */
export function useFormats(timeZone?: string) {
  const { i18n } = useTranslation()
  const tag = TAGS[isLanguage(i18n.language) ? i18n.language : 'en']
  return useMemo(() => {
    const zone = timeZone === undefined ? {} : { timeZone }
    const day = new Intl.DateTimeFormat(tag, { dateStyle: 'long', ...zone })
    const moment = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', ...zone })
    const countries = new Intl.DisplayNames(tag, { type: 'region' })
    const currencies = new Intl.DisplayNames(tag, { type: 'currency' })
    const list = new Intl.ListFormat(tag, { type: 'conjunction' })
    return {
      /** As in "12 March 2026". */
      day: (iso: string) => day.format(new Date(iso)),
      /** As in "12 Mar 2026, 09:14". */
      moment: (iso: string) => moment.format(new Date(iso)),
      country: (code: string) => countries.of(code) ?? code,
      /** As in "Swiss franc (CHF)". */
      currency: (code: string) => `${currencies.of(code) ?? code} (${code})`,
      /** As in "Ada Admin and Bob Beta". */
      names: (names: string[]) => list.format(names),
    }
  }, [tag, timeZone])
}

/** The same, with the days and the times of where the company is: its colleagues abroad read the same ones. */
export function useCompanyFormats() {
  const country = useCompanyCountry()
  return useFormats(country === null ? undefined : TIME_ZONES[country])
}
