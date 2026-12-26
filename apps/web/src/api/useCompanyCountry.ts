import { type Country, todayIn } from '@reimbear/core'
import { useContext } from 'react'
import { CompanyCountry } from '../i18n/locale.ts'

/**
 * The country of the company that this tab works in, which decides what day it is there. Null while it is not known.
 */
export const useCompanyCountry = (): Country | null => useContext(CompanyCountry)

/** The day it is where the company is, written YYYY-MM-DD, and that of the device until its country is known. */
export function useCompanyToday(): string {
  const country = useCompanyCountry()
  const now = new Date()
  if (country !== null) return todayIn(country, now)
  const two = (part: number) => String(part).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}
