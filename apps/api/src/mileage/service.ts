import { inUnit, latestDay, minorDigits } from '@reimbear/core'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { type Created, createOnce, notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { category, expense, expenseLine, type MileageTripRow, mileageTrip, project } from '../db/expense-schema.ts'
import { lockExpenses, lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { judge, missingOf } from '../expenses/checks.ts'
import { merchantSha256 } from '../expenses/duplicates.ts'
import { requirePlaceForExpense, withinHourlyLimit } from '../expenses/limits.ts'
import { mapsSettingsOf, mapsStateOf } from '../maps/settings.ts'
import { wayFor } from '../maps/ways.ts'
import type { Finding, FullExpense } from '../reports/shapes.ts'
import { distanceOf, hasDistance, type SentDistance, type StoredDistance } from './distance.ts'
import { type Owed, owedFor } from './owed.ts'
import { type FoundRule, type Payer, type PayRule, payerOf, ruleFor, type VehicleRow, yearOf } from './rules.ts'
import { isFree, metresOf, submittedTrips } from './submitted.ts'
import { nameWithin, noteOf } from './texts.ts'
import { ownVehicle } from './vehicles.ts'

/** How many expenses a report holds at most. */
const REPORT_SIZE = 500
const PLACE_LENGTH = 200

/** The distance is the way there, which counts twice with `roundTrip`. */
export type TripChanges = SentDistance & {
  spentOn?: string
  vehicleId?: string
  from?: string
  to?: string
  roundTrip?: boolean
  measured?: { wayId: string; bothWays: boolean } | null
  note?: string | null
  categoryId?: string | null
  projectId?: string | null
  reportId?: string | null
}
export type TripInput = TripChanges &
  Required<Pick<TripChanges, 'spentOn' | 'vehicleId' | 'from' | 'to'>> & { id: string }

type MeasuredInput = NonNullable<TripChanges['measured']>

export type StoredTrip = FullExpense & { trip: MileageTripRow; missing: string[] }

export type Estimate = {
  amount: number
  currency: string
  rule: PayRule
  metresBefore: number
  /** Where the amount comes from when it is not what the scale gives at this place. */
  year: Omit<Owed, 'amount'> | null
}

type Driven = { vehicleId: string; spentOn: string; distance: StoredDistance }

/**
 * What a trip would be paid if it were submitted now. With `expenseId`, it is the change of a stored trip, which keeps
 * its vehicle and its place in the year as `changeTrip` does.
 */
export async function estimateTrip(
  deps: Deps,
  { companyId, userId }: Member,
  { expenseId, vehicleId, spentOn, ...sent }: SentDistance & { expenseId?: string; vehicleId: string; spentOn: string },
): Promise<Estimate> {
  return withCompany(deps.db, companyId, async (tx) => {
    const stored = expenseId === undefined ? null : await ownTrip(tx, userId, expenseId)
    if (stored === undefined) throw notFound()
    const payer = await payerOf(tx, companyId)
    const distance = distanceOf(sent, payer.distanceUnit, stored ? { stored: stored.trip } : {})
    const driven = { vehicleId, spentOn, distance }
    const { vehicle, place } = await keptBy(tx, userId, stored, driven)
    const same = stored && { expenseId: stored.row.id, createdAt: stored.row.createdAt }
    const { owed, currency, found, metresBefore } = await priceTrip(tx, payer, { ...driven, vehicle, same }, place)
    const { amount, ...year } = owed
    return { amount, currency, rule: found.rule, metresBefore, year: amount === year.alone ? null : year }
  })
}

/** Creates a trip as an expense, in a draft or in no report. */
export async function createTrip(
  deps: Deps,
  member: Member,
  input: TripInput,
): Promise<{ created: Created; trip: StoredTrip }> {
  return withinHourlyLimit(deps, member, () => create(deps, member, input))
}

async function create(
  deps: Deps,
  { companyId, userId: ownerId }: Member,
  input: TripInput,
): Promise<{ created: Created; trip: StoredTrip }> {
  const { id, spentOn, categoryId = null, projectId = null, reportId = null } = input
  const [fromPlace, toPlace] = [nameWithin(input.from, PLACE_LENGTH), nameWithin(input.to, PLACE_LENGTH)]
  const note = noteOrNull(input.note)
  return withCompany(deps.db, companyId, async (tx) => {
    const created = await createOnce(tx, { table: expense, id, ownerId }, async (tx) => {
      await requirePlaceForExpense(tx, companyId, ownerId)
      if (reportId !== null) await lockDrafts(tx, ownerId, { from: null, to: reportId })
      await checkChoices(tx, { categoryId, projectId })
      const vehicle = await usableVehicle(tx, ownerId, input.vehicleId)
      const payer = await payerOf(tx, companyId)
      const distance = distanceOf(input, payer.distanceUnit, { roundTrip: input.roundTrip })
      const priced = await priceTrip(tx, payer, { vehicle, spentOn, distance, same: null })
      const { owed, currency, country, found } = priced
      const { amount } = owed
      const driven = { ownerId, from: fromPlace, to: toPlace, vehicleKind: vehicle.kind }
      const measured = input.measured
        ? await measuredBy(tx, driven, input.measured)
        : await notMeasured(tx, deps, companyId)
      await tx.insert(expense).values({
        id,
        companyId,
        ownerId,
        reportId,
        kind: 'mileage',
        spentOn,
        note,
        categoryId,
        projectId,
        country,
        currency,
        amount,
        currencyDigits: minorDigits(currency),
        companyAmount: amount,
        rate: '1',
        rateSource: 'same',
        merchantSha256: merchantSha256(null, { fromPlace, toPlace }),
      })
      await writeLine(tx, companyId, id, amount)
      const rule = { ruleSource: found.source, ruleFrom: found.from }
      const places = { fromPlace, toPlace, ...distance, year: yearOf(spentOn) }
      await tx
        .insert(mileageTrip)
        .values({ companyId, expenseId: id, ownerId, vehicleId: vehicle.id, ...places, ...rule, ...measured })
    })
    const trip = await readTrip(tx, deps, companyId, ownerId, id)
    // The person used the id for a purchase, or withdrew the trip.
    if (!trip) throw new ApiError(409, 'ID_ALREADY_USED')
    return { created, trip }
  })
}

/**
 * Changes a trip while its report is a draft. The place that it had in the year of its vehicle, if it was submitted
 * before, is kept only when its day, its vehicle and its distance stay the same.
 */
export async function changeTrip(
  deps: Deps,
  { companyId, userId: ownerId }: Member,
  id: string,
  { version, ...changes }: TripChanges & { version: number },
): Promise<StoredTrip> {
  if (changes.roundTrip !== undefined && !hasDistance(changes)) throw new ApiError(400, 'INVALID_REQUEST')
  return withCompany(deps.db, companyId, async (tx) => {
    const seen = await readTrip(tx, deps, companyId, ownerId, id)
    if (!seen) throw notFound()
    const leaves = seen.row.reportId
    await lockDrafts(tx, ownerId, { from: leaves, to: changes.reportId === undefined ? leaves : changes.reportId })
    await lockExpenses(tx, [id])
    const stored = await readTrip(tx, deps, companyId, ownerId, id)
    if (!stored) throw notFound()
    versionGuard(version, stored.row.version)
    // Without this, a report that nobody locked would lose an expense.
    if (stored.row.reportId !== leaves) throw new ApiError(409, 'CHANGED_MEANWHILE')

    const { row, trip } = stored
    const { note, categoryId, projectId, reportId } = { ...row, ...changes }
    await checkChoices(tx, {
      categoryId: isSameId(categoryId, row.categoryId) ? null : categoryId,
      projectId: isSameId(projectId, row.projectId) ? null : projectId,
    })
    const spentOn = changes.spentOn ?? row.spentOn
    if (spentOn === null) throw new Error('The trip has no day')
    const payer = await payerOf(tx, companyId)
    const { metres, hundredthsOfMile } = inUnit(payer.distanceUnit, trip)
    const distance = hasDistance(changes)
      ? distanceOf(changes, payer.distanceUnit, { roundTrip: changes.roundTrip, stored: trip })
      : { metres, hundredthsOfMile }
    const driven = { vehicleId: changes.vehicleId ?? trip.vehicleId, spentOn, distance }
    const { vehicle, keepsVehicle, place } = await keptBy(tx, ownerId, stored, driven)
    const same = { expenseId: row.id, createdAt: row.createdAt }
    const { owed, found } = await priceTrip(tx, payer, { vehicle, spentOn, distance, same }, place)
    const { amount } = owed
    const fromPlace = changes.from === undefined ? trip.fromPlace : nameWithin(changes.from, PLACE_LENGTH)
    const toPlace = changes.to === undefined ? trip.toPlace : nameWithin(changes.to, PLACE_LENGTH)
    const now = { ownerId, from: fromPlace, to: toPlace, vehicleKind: vehicle.kind, metres: distance.metres }
    const measured = await measuredAfter(tx, deps, trip, now, changes.measured)

    await tx
      .update(expense)
      .set({
        spentOn,
        note: changes.note === undefined ? note : noteOrNull(changes.note),
        categoryId,
        projectId,
        reportId,
        amount,
        companyAmount: amount,
        merchantSha256: merchantSha256(null, { fromPlace, toPlace }),
        version: sql`${expense.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(expense.companyId, companyId), eq(expense.id, row.id)))
    await writeLine(tx, companyId, row.id, amount)
    await tx
      .update(mileageTrip)
      .set({
        vehicleId: vehicle.id,
        fromPlace,
        toPlace,
        ...distance,
        ...measured,
        year: yearOf(spentOn),
        metresBefore: place,
        // What the vehicle was when the trip was last submitted: the next submission tells whether it changed.
        rule: keepsVehicle ? trip.rule : null,
        ruleSource: found.source,
        ruleFrom: found.from,
      })
      .where(and(eq(mileageTrip.companyId, companyId), eq(mileageTrip.expenseId, row.id)))
    const changed = await readTrip(tx, deps, companyId, ownerId, id)
    if (!changed) throw new Error('The trip was not found after its change')
    return changed
  })
}

/** Where a trip goes, and what has to be so for a way to be its own. */
type Driving = { ownerId: string; from: string; to: string; vehicleKind: VehicleRow['kind'] }
type MeasuredColumns = Pick<MileageTripRow, 'wayId' | 'measured' | 'measurable'>

/** What a trip keeps of the way that its distance comes from, which has its places and its kind of vehicle. */
async function measuredBy(tx: Tx, driving: Driving, { wayId, bothWays }: MeasuredInput): Promise<MeasuredColumns> {
  const way = await wayFor(tx, { ...driving, id: wayId })
  if (!way) throw new ApiError(422, 'UNKNOWN_WAY')
  const { id, provider, measuredAt } = way
  const metres = bothWays ? way.metres * 2 : way.metres
  const measured = { bothWays, metres, provider, measuredAt: measuredAt.toISOString() }
  return { wayId: id, measured, measurable: false }
}

/** A distance that somebody typed, and whether a service could have measured it at that moment. */
async function notMeasured(tx: Tx, deps: Deps, companyId: string): Promise<MeasuredColumns> {
  const measurable = mapsStateOf(deps, await mapsSettingsOf(tx, companyId)) === 'working'
  return { wayId: null, measured: null, measurable }
}

/**
 * The same after a change. What the change does not say of the way stays while the way still fits. Without a way, only
 * another place or another distance was typed now.
 */
async function measuredAfter(
  tx: Tx,
  deps: Deps,
  trip: MileageTripRow,
  now: Driving & { metres: number },
  input: TripChanges['measured'],
): Promise<MeasuredColumns> {
  if (input) return measuredBy(tx, now, input)
  const { wayId, measured, measurable } = trip
  if (wayId === null) {
    const isAsBefore = now.from === trip.fromPlace && now.to === trip.toPlace && now.metres === trip.metres
    return isAsBefore ? { wayId, measured, measurable } : notMeasured(tx, deps, trip.companyId)
  }
  const fits = input === undefined && (await wayFor(tx, { ...now, id: wayId })) !== undefined
  return fits ? { wayId, measured, measurable } : notMeasured(tx, deps, trip.companyId)
}

/** Writes the one line of a trip, at 0% VAT. The account that an accountant chose for it stays. */
export async function writeLine(tx: Tx, companyId: string, expenseId: string, gross: number): Promise<void> {
  const ofExpense = and(eq(expenseLine.companyId, companyId), eq(expenseLine.expenseId, expenseId))
  await tx.delete(expenseLine).where(and(ofExpense, gt(expenseLine.position, 1)))
  const line = { vatRate: 0, gross, vat: 0 }
  await tx
    .insert(expenseLine)
    .values({ companyId, expenseId, position: 1, ...line })
    .onConflictDoUpdate({ target: [expenseLine.companyId, expenseLine.expenseId, expenseLine.position], set: line })
}

/**
 * What a trip keeps of what is stored: its vehicle, archived or not, and its place in the year, but that only when its
 * day, its vehicle and its distance stay the same.
 */
async function keptBy(
  tx: Tx,
  ownerId: string,
  stored: Pick<StoredTrip, 'row' | 'trip'> | null,
  { vehicleId, spentOn, distance: { metres } }: Driven,
): Promise<{ vehicle: VehicleRow; keepsVehicle: boolean; place: number | null }> {
  if (!stored || !isSameId(vehicleId, stored.trip.vehicleId)) {
    return { vehicle: await usableVehicle(tx, ownerId, vehicleId), keepsVehicle: false, place: null }
  }
  const { row, trip } = stored
  const vehicle = await ownVehicle(tx, ownerId, trip.vehicleId)
  if (!vehicle) throw new Error('The vehicle of the trip was not found')
  const keepsPlace = spentOn === row.spentOn && metres === trip.metres
  return { vehicle, keepsVehicle: true, place: keepsPlace ? trip.metresBefore : null }
}

type PricedTrip = {
  vehicle: VehicleRow
  spentOn: string
  distance: StoredDistance
  /** The trip as it is stored. One that is not comes after the others of its day. */
  same: { expenseId: string; createdAt: Date } | null
}

/** What a trip is owed, at its `place` in the year while that is free, or else after all that is submitted now. */
async function priceTrip(
  tx: Tx,
  payer: Payer,
  { vehicle, spentOn, distance, same }: PricedTrip,
  place: number | null = null,
) {
  const { country, currency } = payer
  const { metres } = distance
  // Whoever drives can be where the next day has begun already.
  if (spentOn > latestDay(new Date())) throw new ApiError(422, 'DATE_IN_FUTURE')
  const found: FoundRule = ruleFor(payer, vehicle, spentOn)
  const year = yearOf(spentOn)
  const submitted = await submittedTrips(tx, { years: [year], vehicleId: vehicle.id })
  const keepsPlace = place !== null && isFree({ vehicleId: vehicle.id, year, metres, metresBefore: place }, submitted)
  const metresBefore = keepsPlace ? place : metresOf(submitted)
  const { expenseId, createdAt } = same ?? { expenseId: '', createdAt: new Date() }
  const owed = owedFor({ expenseId, createdAt, spentOn, ...distance, metresBefore, rule: found.rule }, submitted)
  return { owed, country, currency, found, metresBefore }
}

/** A trip of this person that they did not withdraw. */
async function ownTrip(tx: Tx, ownerId: string, id: string): Promise<Pick<StoredTrip, 'row' | 'trip'> | undefined> {
  const [found] = await tx
    .select({ row: expense, trip: mileageTrip })
    .from(expense)
    .innerJoin(mileageTrip, and(eq(mileageTrip.companyId, expense.companyId), eq(mileageTrip.expenseId, expense.id)))
    .where(and(eq(expense.id, id), eq(expense.ownerId, ownerId), isNull(expense.withdrawnAt)))
  return found
}

/** Reads a trip of this person that they did not withdraw, with what the screen says of any expense. */
async function readTrip(
  tx: Tx,
  deps: Deps,
  companyId: string,
  ownerId: string,
  id: string,
): Promise<StoredTrip | undefined> {
  const found = await ownTrip(tx, ownerId, id)
  if (!found) return undefined
  const lines = await tx.select().from(expenseLine).where(eq(expenseLine.expenseId, found.row.id))
  const none: Finding[] = []
  const full = { ...found, lines, taxes: [], reading: null, findings: none }
  const findings = (await judge(tx, deps, companyId, [full], 'draft')).get(found.row.id)?.findings ?? none
  return { ...full, findings, missing: missingOf({ ...full, findings }) }
}

/** Locks the report that a trip leaves and the one that it joins, which must both be drafts of this person. */
async function lockDrafts(
  tx: Tx,
  ownerId: string,
  { from, to }: { from: string | null; to: string | null },
): Promise<void> {
  const reports = await lockReports(
    tx,
    [from, to].filter((id) => id !== null),
  )
  const joined = reports.find(({ id }) => isSameId(id, to))
  if (to !== null && joined?.ownerId !== ownerId) throw new ApiError(422, 'UNKNOWN_REPORT')
  if (reports.some(({ state }) => state !== 'draft')) throw new ApiError(409, 'REPORT_NOT_DRAFT')
  if (!joined || isSameId(from, to)) return
  // It was made for one expense, and stays empty once that one has left.
  if (joined.single) throw new ApiError(409, 'REPORT_IS_SINGLE')
  if ((await tx.$count(expense, eq(expense.reportId, joined.id))) >= REPORT_SIZE) throw new ApiError(422, 'REPORT_FULL')
}

/** Refuses a category or a project that the company does not have, or no longer offers. */
async function checkChoices(
  tx: Tx,
  { categoryId, projectId }: { categoryId: string | null; projectId: string | null },
): Promise<void> {
  if (categoryId !== null) {
    const offered = await tx.$count(category, and(eq(category.id, categoryId), isNull(category.archivedAt)))
    if (offered === 0) throw new ApiError(422, 'UNKNOWN_CATEGORY')
  }
  if (projectId !== null) {
    const offered = await tx.$count(project, and(eq(project.id, projectId), isNull(project.archivedAt)))
    if (offered === 0) throw new ApiError(422, 'UNKNOWN_PROJECT')
  }
}

/** The vehicle of a new trip: one of this person, and not archived. */
async function usableVehicle(tx: Tx, ownerId: string, id: string): Promise<VehicleRow> {
  const vehicle = await ownVehicle(tx, ownerId, id)
  if (!vehicle || vehicle.archivedAt !== null) throw new ApiError(422, 'UNKNOWN_VEHICLE')
  return vehicle
}

function noteOrNull(note: string | null | undefined): string | null {
  return note === null || note === undefined ? null : noteOf(note)
}

/** Ids come from the client in capitals too. */
function isSameId(one: string | null, other: string | null): boolean {
  return one?.toLowerCase() === other?.toLowerCase()
}
