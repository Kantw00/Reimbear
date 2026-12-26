import { TIME_ZONES } from '@reimbear/core'
import { useMemo } from 'react'
import { useCompanyCountry } from '../../api/useCompanyCountry.ts'
import { writeDay } from '../../i18n/days.ts'
import { useLocale } from '../../i18n/index.ts'

/**
 * Dates and names as the locale of the company writes them. Times are those of the device: for what is of the
 * company and not of the person, use `useCompanyFormats`.
 */
export function useFormats(timeZone?: string) {
  const locale = useLocale()
  return useMemo(() => {
    const zone = timeZone === undefined ? {} : { timeZone }
    const time = { hour: '2-digit', minute: '2-digit' } as const
    const inTable = { day: 'numeric', month: 'short', year: 'numeric', ...time } as const
    const short = new Intl.DateTimeFormat(locale, { ...inTable, ...zone })
    const long = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', ...zone })
    const countries = new Intl.DisplayNames(locale, { type: 'region' })
    const currencies = new Intl.DisplayNames(locale, { type: 'currency' })
    const list = new Intl.ListFormat(locale, { type: 'conjunction' })
    return {
      /** As in "12 March 2026". */
      day: (iso: string) => writeDay(iso, locale, { timeZone }),
      /** As in "12 March 2026 at 09:14". */
      moment: (iso: string) => long.format(new Date(iso)),
      /** As in "12 Mar 2026, 09:14", for the column of a table. */
      shortMoment: (iso: string) => short.format(new Date(iso)),
      country: (code: string) => countries.of(code) ?? code,
      /** As in "Swiss franc (CHF)". */
      currency: (code: string) => `${currencies.of(code) ?? code} (${code})`,
      /** As in "Ada Admin and Bob Beta". */
      names: (names: string[]) => list.format(names),
    }
  }, [locale, timeZone])
}

/** The same, with the days and the times of where the company is: its colleagues abroad read the same ones. */
export function useCompanyFormats() {
  const country = useCompanyCountry()
  return useFormats(country === null ? undefined : TIME_ZONES[country])
}
