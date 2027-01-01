import { yearAmount } from '@reimbear/countries'
import { and, asc, eq, inArray, isNull, ne, notExists } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../db/client.ts'
import { expense, memberView, mileageTrip, report, vehicle } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { type FixedRule, fixedRuleOf, payerOf, type VehicleKind } from './rules.ts'

/** A trip that counts in the year of its vehicle. */
export type CountedTrip = {
  expenseId: string
  ownerId: string
  vehicleId: string
  kind: VehicleKind
  year: number
  spentOn: string
  createdAt: Date
  metres: number
  hundredthsOfMile: number | null
  metresBefore: number | null
  amount: number
  rule: FixedRule
}

type Dated = Pick<CountedTrip, 'expenseId' | 'spentOn' | 'createdAt'>

/** The order in which the trips of a year are on the scale: by day, then by creation. */
export const byDay = (one: Dated, other: Dated): number =>
  compared(one.spentOn, other.spentOn) ||
  one.createdAt.getTime() - other.createdAt.getTime() ||
  compared(one.expenseId, other.expenseId)

const compared = (one: string, other: string) => Number(one > other) - Number(one < other)

/**
 * The trips in the reports past draft, by day and then by creation: all of these years, or those of some people or of
 * one vehicle. One that a reversal took back is left out: it was not paid in the end.
 */
export async function submittedTrips(
  tx: Tx,
  { years, ownerIds, vehicleId }: { years: readonly number[]; ownerIds?: readonly string[]; vehicleId?: string },
): Promise<CountedTrip[]> {
  const reversal = alias(expense, 'reversal')
  const rows = await tx
    .select({
      ...{ trip: mileageTrip, kind: vehicle.kind },
      ...{ spentOn: expense.spentOn, createdAt: expense.createdAt, amount: expense.companyAmount },
    })
    .from(mileageTrip)
    .innerJoin(expense, and(eq(expense.companyId, mileageTrip.companyId), eq(expense.id, mileageTrip.expenseId)))
    .innerJoin(report, and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId)))
    .innerJoin(vehicle, and(eq(vehicle.companyId, mileageTrip.companyId), eq(vehicle.id, mileageTrip.vehicleId)))
    .where(
      and(
        inArray(mileageTrip.year, [...years]),
        ownerIds && inArray(mileageTrip.ownerId, [...ownerIds]),
        vehicleId === undefined ? undefined : eq(mileageTrip.vehicleId, vehicleId),
        ne(report.state, 'draft'),
        isNull(expense.withdrawnAt),
        notExists(
          tx
            .select({ id: reversal.id })
            .from(reversal)
            .where(and(eq(reversal.companyId, expense.companyId), eq(reversal.reversesId, expense.id))),
        ),
      ),
    )
  const trips = rows.map(({ trip, kind, spentOn, createdAt, amount }) => {
    const { expenseId, ownerId, vehicleId, year, metres, hundredthsOfMile, metresBefore } = trip
    const distance = { metres, hundredthsOfMile, metresBefore }
    const rule = fixedRuleOf(trip)
    if (spentOn === null || amount === null || !rule) {
      throw new Error('A submitted trip lacks its day, its amount or its rule')
    }
    return { expenseId, ownerId, vehicleId, kind, year, spentOn, createdAt, ...distance, amount, rule }
  })
  return trips.sort(byDay)
}

export function metresOf(trips: readonly { metres: number }[]): number {
  return trips.reduce((sum, { metres }) => sum + metres, 0)
}

export function paidFor(trips: readonly { amount: number }[]): number {
  return trips.reduce((sum, { amount }) => sum + amount, 0)
}

/** Where a trip is in the year of its vehicle: `metresBefore` were driven when it starts. */
export type Place = { vehicleId: string; year: number; metres: number; metresBefore: number | null }

/** Whether none of these trips covers a part of the scale that a trip of the same vehicle and year has at this place. */
export function isFree(place: Place & { metresBefore: number }, trips: readonly Place[]): boolean {
  const end = place.metresBefore + place.metres
  return !trips.some(
    ({ vehicleId, year, metres, metresBefore }) =>
      vehicleId === place.vehicleId &&
      year === place.year &&
      metresBefore !== null &&
      metresBefore < end &&
      place.metresBefore < metresBefore + metres,
  )
}

export type VehicleYear = {
  userId: string
  person: string
  vehicleId: string
  name: string
  registration: string
  kind: VehicleKind
  metres: number
  paid: number
  /** What the same trips are worth in the order of their days, each by its own rule. */
  scale: number
  /** What was paid too much, or too little when it is negative. */
  difference: number
}

/** What each vehicle was paid for a year, beside what the scale gives for the trips that count now. */
export async function yearTable(
  deps: Deps,
  companyId: string,
  year: number,
): Promise<{ year: number; currency: string; vehicles: VehicleYear[] }> {
  return withCompany(deps.db, companyId, async (tx) => {
    const { currency } = await payerOf(tx, companyId)
    const trips = Map.groupBy(await submittedTrips(tx, { years: [year] }), ({ vehicleId }) => vehicleId)
    if (trips.size === 0) return { year, currency, vehicles: [] }
    const owned = await tx
      .select({ vehicle, person: memberView.name })
      .from(vehicle)
      .innerJoin(memberView, and(eq(memberView.companyId, vehicle.companyId), eq(memberView.userId, vehicle.ownerId)))
      .where(inArray(vehicle.id, [...trips.keys()]))
      .orderBy(asc(memberView.name), asc(vehicle.ownerId), asc(vehicle.createdAt), asc(vehicle.id))
    const vehicles = owned.map(({ vehicle: { id, ownerId, name, registration, kind }, person }) => {
      const driven = trips.get(id) ?? []
      const paid = paidFor(driven)
      const scale = yearAmount(driven)
      const metres = metresOf(driven)
      const named = { userId: ownerId, person, vehicleId: id, name, registration, kind }
      return { ...named, metres, paid, scale, difference: paid - scale }
    })
    return { year, currency, vehicles }
  })
}
