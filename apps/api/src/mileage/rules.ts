import { type AnyCountry, type DistanceUnit, type TimeZone, timeZoneOf, withSupplement } from '@reimbear/core'
import { electricSupplementOn, type MileageOption, mileageOn, rulesOf, type TripRule } from '@reimbear/countries'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { type MileageTripRow, mileageRate, settingChange, type vehicle } from '../db/expense-schema.ts'
import { companySettings } from '../db/schema.ts'
import { ApiError } from '../errors.ts'

export type VehicleRow = typeof vehicle.$inferSelect
export type VehicleKind = VehicleRow['kind']
export type RateRow = typeof mileageRate.$inferSelect
/** A rate with who set the value that it has now. */
type SetRate = RateRow & { setBy: string | null }

/** What a rate pays, as a decimal text, and for how far: a kilometre or a mile. */
export type Price = { amount: string; unit: DistanceUnit }

/** A rate that the company pays, and not its way back to the official one. */
export type OwnRate = SetRate & { price: Price }

/** A rate that is there no more, with who removed it. */
type RemovedRate = Pick<RateRow, 'vehicleKind' | 'fromDay'> & { removedBy: string }

/** What a company pays by: the rules of its country, and its own rates, from the oldest. */
export type Payer = {
  companyId: string
  country: AnyCountry
  currency: string
  timeZone: TimeZone
  /** What its people type a distance in, and what it is shown in. */
  distanceUnit: DistanceUnit
  rates: SetRate[]
  removed: RemovedRate[]
}

/** A rule with what else decides on the amount, or has to be said of it. */
export type PayRule = TripRule & {
  /** Null for the company's own rate: only the company knows. */
  includesFuel: boolean | null
}

/** The rule of a trip as it was paid, with what the vehicle was then: its owner can change it later. */
export type FixedRule = PayRule & { vehicle: Pick<VehicleRow, 'registration' | 'kind' | 'optionId' | 'electric'> }

export type FoundRule = {
  rule: PayRule
  source: MileageTripRow['ruleSource']
  /** Who made this the rule of the day: who set the rate, and whoever removed one that would come before it. */
  chosenBy: string[]
  /** The first day of the rule. */
  from: string
  /** Up to where the country accepts what is paid, whoever set the rate. */
  limits: MileageOption['limits'] | null
}

export async function payerOf(tx: Tx, companyId: string): Promise<Payer> {
  const [settings] = await tx
    .select({
      country: companySettings.country,
      currency: companySettings.currency,
      timeZone: companySettings.timeZone,
      distanceUnit: companySettings.distanceUnit,
    })
    .from(companySettings)
    .where(eq(companySettings.companyId, companyId))
  if (!settings) throw new Error('The settings of the company were not found')
  const set = lastSetting(tx, companyId)
  const rows = await tx
    .select({ rate: mileageRate, setBy: set.actorId })
    .from(mileageRate)
    .leftJoin(set, eq(set.targetId, mileageRate.id))
    .where(eq(mileageRate.companyId, companyId))
    .orderBy(asc(mileageRate.fromDay))
  const rates = rows.map(({ rate, setBy }) => ({ ...rate, setBy }))
  return { companyId, ...settings, timeZone: timeZoneOf(settings), rates, removed: await removedRates(tx, companyId) }
}

/** The rates that were removed, each with who did it last. Only the history still knows them. */
async function removedRates(tx: Tx, companyId: string): Promise<RemovedRate[]> {
  const vehicleKind = sql<VehicleKind>`${settingChange.before} ->> 'vehicleKind'`
  const fromDay = sql<string>`${settingChange.before} ->> 'fromDay'`
  return tx
    .selectDistinctOn([vehicleKind, fromDay], {
      vehicleKind,
      fromDay,
      removedBy: settingChange.actorId,
    })
    .from(settingChange)
    .where(
      and(
        eq(settingChange.companyId, companyId),
        eq(settingChange.area, 'mileage-rate'),
        // JSON has a null of its own.
        sql`coalesce(jsonb_typeof(${settingChange.after}), 'null') = 'null'`,
      ),
    )
    .orderBy(vehicleKind, fromDay, desc(settingChange.at))
}

/** Who last set each rate of the company. The row of a rate does not tell: it stays when its value changes. */
function lastSetting(tx: Tx, companyId: string) {
  return tx
    .selectDistinctOn([settingChange.targetId], {
      targetId: settingChange.targetId,
      actorId: settingChange.actorId,
    })
    .from(settingChange)
    .where(and(eq(settingChange.companyId, companyId), eq(settingChange.area, 'mileage-rate')))
    .orderBy(settingChange.targetId, desc(settingChange.at))
    .as('last_setting')
}

/** What the company decided last for a kind of vehicle on a day: a rate of its own, or its way back to the official one. */
function lastRateOn(payer: Payer, kind: VehicleKind, day: string): SetRate | undefined {
  return payer.rates.findLast(({ vehicleKind, fromDay }) => vehicleKind === kind && fromDay <= day)
}

/** What a rate of the company pays, or null where it goes back to the official one. */
export function priceOf({
  perKm,
  perMile,
}: {
  perKm: string | null
  perMile?: string | null | undefined
}): Price | null {
  if (perMile != null) return { amount: perMile, unit: 'mile' }
  return perKm === null ? null : { amount: perKm, unit: 'km' }
}

/** The company's own rate for a kind of vehicle on a day. There is none once it went back to the official one. */
export function ownRateOn(payer: Payer, kind: VehicleKind, day: string): OwnRate | undefined {
  const last = lastRateOn(payer, kind, day)
  const price = last ? priceOf(last) : null
  return last && price ? { ...last, price } : undefined
}

/** It pays by the unit that it was set in, whatever the company counts in now: another unit would be another rate. */
export function ruleOfOwnRate({ currency }: Payer, { price: { amount, unit } }: OwnRate): PayRule {
  const rule = { kind: 'rate', currency, includesFuel: null, roundsUpKilometre: false } as const
  return unit === 'mile' ? { ...rule, perMile: amount } : { ...rule, perKm: amount }
}

export function ruleOfOption({ rule, includesFuel, roundsUpKilometre }: MileageOption): PayRule {
  return { ...rule, includesFuel, roundsUpKilometre }
}

/** The rule of a vehicle on a day: the company's own rate, or else that of the country. Throws when there is none. */
export function ruleFor(payer: Payer, vehicle: VehicleRow, day: string): FoundRule {
  const option = countryOption(payer, vehicle, day)
  const limits = option?.limits ?? null
  const last = lastRateOn(payer, vehicle.kind, day)
  // A rate with a later first day than the one that is left would be the rate of this day, had it not been removed.
  const removedBy = payer.removed
    .filter(({ vehicleKind, fromDay }) => vehicleKind === vehicle.kind && fromDay <= day)
    .filter(({ fromDay }) => last === undefined || fromDay > last.fromDay)
    .map((removed) => removed.removedBy)
  // Whoever went back to the official rate chose it too.
  const chosenBy = last?.setBy ? [last.setBy, ...removedBy] : removedBy
  const own = ownRateOn(payer, vehicle.kind, day)
  if (own) return { rule: ruleOfOwnRate(payer, own), source: 'company', chosenBy, from: own.fromDay, limits }

  const from = rulesOf(payer.country).mileage?.findLast((entry) => entry.from <= day)?.from
  if (!option || from === undefined) throw new ApiError(422, 'MILEAGE_RATE_MISSING')
  const rule = ruleOfOption(option)
  const supplement = vehicle.electric ? electricSupplementOn(payer.country, day) : null
  const paid = supplement === null ? rule : { ...rule, ...withSupplement(rule, supplement) }
  return { rule: paid, source: 'country', chosenBy, from, limits }
}

/**
 * The official rates of a day. They are amounts in the currency of the country, so a company that keeps its accounts in
 * another one has none: it sets its own.
 */
export function officialOptionsOn({ country, currency }: Pick<Payer, 'country' | 'currency'>, day: string) {
  return (mileageOn(country, day) ?? []).filter(({ rule }) => rule.currency === currency)
}

function countryOption(payer: Payer, vehicle: VehicleRow, day: string): MileageOption | undefined {
  const options = officialOptionsOn(payer, day).filter((option) => option.vehicle === vehicle.kind)
  if (vehicle.optionId !== null) return options.find(({ id }) => id === vehicle.optionId)
  // Where a country has one rate for this kind of vehicle, there was nothing to choose.
  return options.length === 1 ? options[0] : undefined
}

/** Whether a country has, or had, this option for this kind of vehicle. */
export function isOption(country: AnyCountry, kind: VehicleKind, optionId: string): boolean {
  const options = (rulesOf(country).mileage ?? []).flatMap(({ value }) => value)
  return options.some(({ id, vehicle }) => id === optionId && vehicle === kind)
}

/** The rule that `fixMileage` stored with a trip, or null for one that was never submitted. */
export function fixedRuleOf({ rule }: Pick<MileageTripRow, 'rule'>): FixedRule | null {
  return (rule ?? null) as FixedRule | null
}

export function yearOf(day: string): number {
  return Number(day.slice(0, 4))
}
