import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { expense, mileageTrip, vehicle } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import type { Finding } from '../reports/shapes.ts'
import {
  expenseAmountBy,
  type FixedRule,
  type FoundRule,
  fixedRuleOf,
  payerOf,
  ruleFor,
  type VehicleRow,
} from './rules.ts'
import { writeLine } from './service.ts'
import { type CountedTrip, isFree, metresOf, type Place, submittedTrips } from './submitted.ts'

/**
 * Fixes the amounts of the trips among these expenses when their report is submitted, and returns the flags of each
 * trip by the id of its expense.
 *
 * Call it while the report is still a draft, after `lockReports` and `lockExpenses`, and submit the report in the same
 * transaction: until its end, no other report of the same person passes the lock on the vehicles.
 */
export async function fixMileage(
  tx: Tx,
  _deps: Deps,
  companyId: string,
  expenseIds: readonly string[],
): Promise<Map<string, Finding[]>> {
  const flags = new Map<string, Finding[]>()
  const trips = await tripsAmong(tx, expenseIds)
  if (trips.length === 0) return flags

  const ownerIds = [...new Set(trips.map(({ trip }) => trip.ownerId))]
  const vehicles = await lockVehicles(tx, ownerIds)
  const payer = await payerOf(tx, companyId)
  // The year before tells whether a vehicle changed over New Year.
  const years = [...new Set(trips.flatMap(({ trip }) => [trip.year - 1, trip.year]))]
  const earlier = await submittedTrips(tx, { years, ownerIds })
  /** The places that are taken: those submitted, and those that the trips here had and keep. */
  const taken: Place[] = [...earlier]
  const kept = new Map<string, number>()
  for (const { trip } of trips) {
    const { expenseId, vehicleId, year, metres, metresBefore } = trip
    // While the report was a draft, another trip may have taken the place. The scale would then start twice.
    if (metresBefore === null || !isFree({ vehicleId, year, metres, metresBefore }, taken)) continue
    kept.set(expenseId, metresBefore)
    taken.push({ vehicleId, year, metres, metresBefore })
  }

  for (const { trip, spentOn, amount: estimated } of trips) {
    const driven = vehicles.get(trip.vehicleId)
    if (!driven || spentOn === null) throw new Error('A trip lacks its vehicle or its day')
    const { expenseId, ownerId, vehicleId, year, metres } = trip
    const found = ruleFor(payer, driven, spentOn)
    const place = kept.get(expenseId)
    const metresBefore =
      place ?? metresOf(taken.filter((other) => other.vehicleId === vehicleId && other.year === year))
    if (place === undefined) taken.push({ vehicleId, year, metres, metresBefore })
    const amount = expenseAmountBy(found.rule, { metres, metresBefore })
    const { registration, kind, optionId, electric } = driven
    const rule: FixedRule = { ...found.rule, vehicle: { registration, kind, optionId, electric } }

    const counted = { expenseId, ownerId, vehicleId, kind, year, spentOn, metres, metresBefore, amount, rule }
    flags.set(expenseId, flagsOf(counted, { ...found, earlier, lastRule: fixedRuleOf(trip) }))
    earlier.push(counted)

    const ofTrip = and(eq(mileageTrip.companyId, companyId), eq(mileageTrip.expenseId, expenseId))
    const fixed = { metresBefore, rule, ruleSource: found.source, ruleFrom: found.from }
    await tx.update(mileageTrip).set(fixed).where(ofTrip)
    if (amount === estimated) continue
    await tx
      .update(expense)
      .set({ amount, companyAmount: amount, version: sql`${expense.version} + 1`, updatedAt: new Date() })
      .where(and(eq(expense.companyId, companyId), eq(expense.id, expenseId)))
    await writeLine(tx, companyId, expenseId, amount)
  }
  return flags
}

function tripsAmong(tx: Tx, expenseIds: readonly string[]) {
  return tx
    .select({ trip: mileageTrip, spentOn: expense.spentOn, amount: expense.companyAmount })
    .from(mileageTrip)
    .innerJoin(expense, and(eq(expense.companyId, mileageTrip.companyId), eq(expense.id, mileageTrip.expenseId)))
    .where(inArray(mileageTrip.expenseId, [...expenseIds]))
    .orderBy(asc(expense.spentOn), asc(expense.createdAt), asc(expense.id))
}

/**
 * Makes the other submissions of these people wait. All their vehicles are locked, not only those of the trips: a flag
 * compares a vehicle with the others of its owner.
 */
async function lockVehicles(tx: Tx, ownerIds: readonly string[]): Promise<Map<string, VehicleRow>> {
  const rows = await tx
    .select()
    .from(vehicle)
    .where(inArray(vehicle.ownerId, [...ownerIds]))
    .orderBy(asc(vehicle.id))
    .for('no key update')
  return new Map(rows.map((row) => [row.id, row]))
}

type Context = {
  /** The trips that were submitted before, and those of the same report that come before. */
  earlier: readonly CountedTrip[]
  limits: FoundRule['limits']
  chosenBy: FoundRule['chosenBy']
  /** The rule of the trip when it was last submitted, if it was. */
  lastRule: FixedRule | null
}

/** What the approver should look at. `otherExpenseId` is the trip to compare with, of the other vehicle or before. */
function flagsOf(trip: CountedTrip, { earlier, limits, chosenBy, lastRule }: Context): Finding[] {
  const flag = (kind: Finding['kind'], other: CountedTrip | undefined): Finding => ({
    kind,
    level: 'warn',
    rule: null,
    otherExpenseId: other?.expenseId ?? null,
    explanation: null,
  })
  const ofPerson = earlier.filter(({ ownerId }) => ownerId === trip.ownerId)
  const sameKind = ofPerson.filter(({ kind, year }) => kind === trip.kind && year === trip.year)
  const sameVehicle = ofPerson.filter(({ vehicleId }) => vehicleId === trip.vehicleId)
  const flags: Finding[] = []

  const others = sameKind.filter(({ vehicleId }) => vehicleId !== trip.vehicleId)
  // The trip that opened the scale of the vehicle may have changed or gone since. Then the next one says it.
  const isFirst =
    trip.metresBefore === 0 || !sameVehicle.some(({ year, metresBefore }) => year === trip.year && metresBefore === 0)
  if (others.length > 0 && isFirst) flags.push(flag('new-vehicle', others.at(-1)))

  const previous = sameVehicle.at(-1)
  if (isPaidOtherwise(trip.rule, previous?.rule) || isPaidOtherwise(trip.rule, lastRule)) {
    flags.push(flag('vehicle-changed', previous))
  }

  if (limits && passesLimit(trip, sameKind, limits)) flags.push(flag('mileage-limit', undefined))
  if (chosenBy.includes(trip.ownerId)) flags.push(flag('rate-set-by-driver', undefined))
  return flags
}

function isPaidOtherwise(rule: FixedRule | null, other: FixedRule | null | undefined): boolean {
  if (!rule || !other) return false
  return rule.vehicle.optionId !== other.vehicle.optionId || rule.vehicle.electric !== other.vehicle.electric
}

/** The limits are those of a person, so another vehicle of the same kind does not start them again. */
function passesLimit(
  trip: CountedTrip,
  sameKind: readonly CountedTrip[],
  { yearlyKm, monthlyAmount }: NonNullable<FoundRule['limits']>,
): boolean {
  const month = trip.spentOn.slice(0, 7)
  const paid = sameKind
    .filter(({ spentOn }) => spentOn.startsWith(month))
    .reduce((sum, { amount }) => sum + amount, trip.amount)
  const metres = metresOf(sameKind) + trip.metres
  return (yearlyKm !== null && metres > yearlyKm * 1_000) || (monthlyAmount !== null && paid > monthlyAmount)
}
