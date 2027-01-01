import { isCountry } from './countries.ts'
import type { AnyCountry } from './country-codes.ts'

/** What a company counts its distances in. */
export const DISTANCE_UNITS = ['km', 'mile'] as const
export type DistanceUnit = (typeof DISTANCE_UNITS)[number]

/**
 * How a company writes down the taxes of a purchase at home. `rates`: one tax on each line, by its rate. `printed`: the
 * names and the amounts that the receipt shows, all of it cost.
 */
export const TAX_MODES = ['rates', 'printed'] as const
export type TaxMode = (typeof TAX_MODES)[number]

/**
 * Whether the taxes of a purchase are kept as the receipt prints them, all of it cost: abroad always, and at home when
 * the company writes them down so. A country that is not known yet counts as home. A server from before the two ways
 * names none, and has rates.
 */
export function keepsTaxesAsPrinted(
  country: string | null,
  company: { country: string; taxMode?: TaxMode | undefined },
): boolean {
  return company.taxMode === 'printed' || (country !== null && country !== company.country)
}

/** Where people count the way by road in miles. */
const COUNTRIES_IN_MILES: ReadonlySet<AnyCountry> = new Set(['GB', 'LR', 'MM', 'US'])

/** The unit that a company starts with. It can choose the other one. */
export function distanceUnitOf(country: AnyCountry): DistanceUnit {
  return COUNTRIES_IN_MILES.has(country) ? 'mile' : 'km'
}

/** How a company starts to write down its taxes. Where we know no rates, nothing says that any tax comes back. */
export function taxModeOf(country: AnyCountry): TaxMode {
  return isCountry(country) ? 'rates' : 'printed'
}
