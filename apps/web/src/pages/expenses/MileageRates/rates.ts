import type { DistanceUnit } from '@reimbear/core'
import type { ListedRate, OfficialOption, VehicleKind } from '../configure/types.ts'

export const VEHICLES: readonly VehicleKind[] = ['car', 'motorcycle', 'moped', 'bicycle']

/** What a rate pays, as a decimal text, for a kilometre or for a mile. */
export type Price = { amount: string; unit: DistanceUnit }

/** What a decision pays, or null where the company goes back to the official rate. */
export function priceOf({ perKm, perMile }: Pick<ListedRate, 'perKm' | 'perMile'>): Price | null {
  if (perMile !== undefined) return { amount: perMile, unit: 'mile' }
  return perKm === null ? null : { amount: perKm, unit: 'km' }
}

/**
 * What the company decided for a vehicle on a day: the decision that began last. Without a price, it went back to the
 * official rate. Days written YYYY-MM-DD sort as texts.
 */
export function decisionOn(rates: readonly ListedRate[], vehicle: VehicleKind, day: string): ListedRate | undefined {
  return ofVehicle(rates, vehicle).findLast(({ fromDay }) => fromDay <= day)
}

/** The decisions for a vehicle that begin after a day, the next one first. */
export function decisionsAfter(rates: readonly ListedRate[], vehicle: VehicleKind, day: string): ListedRate[] {
  return ofVehicle(rates, vehicle).filter(({ fromDay }) => fromDay > day)
}

const ofVehicle = (rates: readonly ListedRate[], vehicle: VehicleKind) =>
  rates.filter(({ vehicleKind }) => vehicleKind === vehicle).toSorted((a, b) => (a.fromDay < b.fromDay ? -1 : 1))

/**
 * What a country publishes for a vehicle: nothing, one amount for each kilometre, a yearly scale, or several classes.
 */
export type Official =
  { kind: 'none' } | { kind: 'rate'; perKm: string; currency: string } | { kind: 'scale' | 'classes' }

export function officialOf(options: readonly OfficialOption[]): Official {
  const [first] = options
  if (first === undefined) return { kind: 'none' }
  if (options.some(({ rule }) => rule.kind === 'scale')) return { kind: 'scale' }
  if (options.length > 1 || first.rule.kind !== 'rate') return { kind: 'classes' }
  return { kind: 'rate', perKm: first.rule.perKm, currency: first.rule.currency }
}

/** The least and the most that a country pays for a kilometre with a vehicle, whatever its class and its year. */
export type OfficialRange = { least: number; most: number }

/** Null where nothing is published, or not in the currency of the company. */
export function officialRangeOf(options: readonly OfficialOption[], currency: string): OfficialRange | null {
  const rates = options
    .filter(({ rule }) => rule.currency === currency)
    .flatMap(({ rule }) => (rule.kind === 'scale' ? rule.bands.map(({ perKm }) => perKm) : [rule.perKm]))
    .map(Number)
  return rates.length === 0 ? null : { least: Math.min(...rates), most: Math.max(...rates) }
}

/** Whether a rate is so far from the official ones that a figure or the point is likely in the wrong place. */
export function farFrom({ amount, unit }: Price, official: OfficialRange | null): 'more' | 'less' | null {
  if (official === null) return null
  // The official ones are by the kilometre. This compares, and pays nothing.
  const rate = unit === 'mile' ? Number(amount) / 1.609344 : Number(amount)
  if (rate > 2 * official.most) return 'more'
  return rate < official.least / 2 ? 'less' : null
}

/** Reads what a kilometre or a mile pays as a person types it, into the text that the server takes. */
export function readRate(text: string): string | null {
  const typed = text.trim().replace(',', '.')
  return /^\d{1,4}(\.\d{1,4})?$/.test(typed) && /[1-9]/.test(typed) ? typed : null
}
