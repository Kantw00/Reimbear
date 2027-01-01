import {
  type AnyCountry,
  COUNTRIES,
  type DistanceUnit,
  distanceUnitOf,
  isCountry,
  isCurrencyInForce,
  isTimeZone,
  type TaxMode,
  TIME_ZONES,
  type TimeZone,
  taxModeOf,
} from '@reimbear/core'
import { sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { ApiError } from '../errors.ts'
import type { Locale } from '../jobs/email.ts'

/** What is said of a company when it is made. What is left out has a default, or is refused where there is none. */
export type CompanyStart = {
  country: AnyCountry
  locale: Locale
  currency?: string
  timeZone?: string
  distanceUnit?: DistanceUnit
  taxMode?: TaxMode
}

/** The same with nothing left out, as the settings of the company hold it. */
export type StartingSettings = Omit<Required<CompanyStart>, 'timeZone'> & { timeZone: TimeZone }

/** The refusals of a company that is made: what has to be said and was not, and what does not exist. */
export const START_REFUSALS = ['CURRENCY_REQUIRED', 'TIME_ZONE_REQUIRED', 'UNKNOWN_CURRENCY', 'UNKNOWN_TIME_ZONE']

/**
 * What a company starts with. In a country with rules, its currency and the time zone of its capital are proposed, as
 * before there was a choice. In any other country both have to be said: they can be guessed, but not known, and the
 * currency never changes. Whether the database knows the time zone is asked by `requireTimeZone`.
 */
export function startingSettings({ country, locale, ...sent }: CompanyStart): StartingSettings {
  const usual = isCountry(country) ? { currency: COUNTRIES[country], timeZone: TIME_ZONES[country] } : null
  const currency = sent.currency ?? usual?.currency
  const timeZone = sent.timeZone ?? usual?.timeZone
  if (currency === undefined) throw new ApiError(422, 'CURRENCY_REQUIRED')
  if (timeZone === undefined) throw new ApiError(422, 'TIME_ZONE_REQUIRED')
  if (!isCurrencyInForce(currency)) throw new ApiError(422, 'UNKNOWN_CURRENCY')
  if (!isTimeZone(timeZone)) throw new ApiError(422, 'UNKNOWN_TIME_ZONE')
  return {
    country,
    locale,
    currency,
    timeZone,
    distanceUnit: sent.distanceUnit ?? distanceUnitOf(country),
    taxMode: sent.taxMode ?? taxModeOf(country),
  }
}

/**
 * Refuses a time zone that Node.js or PostgreSQL does not know by this very name. Both write the days of the company,
 * and one that the database does not know would break every query that asks for a day.
 */
export async function requireTimeZone(tx: Tx, timeZone: string): Promise<TimeZone> {
  if (!isTimeZone(timeZone)) throw new ApiError(422, 'UNKNOWN_TIME_ZONE')
  // Not by using it: PostgreSQL takes any name with a figure at its end for an offset, such as `Mars/Olympus+5`.
  const { rows } = await tx.execute(sql`select from pg_timezone_names where name = ${timeZone}`)
  if (rows.length === 0) throw new ApiError(422, 'UNKNOWN_TIME_ZONE')
  return timeZone
}
