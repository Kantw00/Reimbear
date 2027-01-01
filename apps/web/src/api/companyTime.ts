import { type AnyCountry, type TimeZone, timeZoneOf, todayIn } from '@reimbear/core'
import { useContext } from 'react'
import { CompanyTimeZone } from '../i18n/locale.ts'

/** What the server says of a company, as it stands in its answers. */
type Told = { country: string; timeZone?: string }

/** The time zone of a company. A server from before companies had one of their own names the country alone. */
export const zoneOf = ({ country, timeZone }: Told): TimeZone =>
  timeZoneOf({ country: country as AnyCountry, timeZone: (timeZone as TimeZone | undefined) ?? null })

/** The day it is where a company is, or was at another moment, written YYYY-MM-DD: the day that the server counts. */
export const companyDay = (company: Told, at = new Date()): string => todayIn(zoneOf(company), at)

/** The time zone of the company that this tab works in, or null while it is not known. */
export const useCompanyTimeZone = (): TimeZone | null => useContext(CompanyTimeZone)

/** The day it is where the company is, written YYYY-MM-DD, and that of the device until its time zone is known. */
export function useCompanyToday(): string {
  const timeZone = useCompanyTimeZone()
  const now = new Date()
  if (timeZone !== null) return todayIn(timeZone, now)
  const two = (part: number) => String(part).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}
