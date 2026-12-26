import { and, desc, eq, exists, gt, lte, notExists, or, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import type { PeriodicTask } from '../background.ts'
import { authCompany } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import { mileageTrip, mileageWay } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { ApiError } from '../errors.ts'
import type { VehicleKind } from '../mileage/rules.ts'
import { askProvider, limitPerson } from './ask.ts'
import { type OpenPlace, openPlace } from './places.ts'
import { mapsSettingsOf, mapsStateOf } from './settings.ts'

export type WayInput = { from: string; to: string; vehicleKind: VehicleKind }
export type Way = {
  id: string
  metres: number
  minutes: number
  from: string
  to: string
  hasFerry: boolean
  hasToll: boolean
}
type WayRow = typeof mileageWay.$inferSelect

const WAYS: RateLimitRule = { name: 'mileage:ways', max: 20, windowSeconds: 60 }

/** How long a way is given again instead of being measured anew: roads change. */
const SAME_FOR_DAYS = 90
/** How long a way is kept for a trip that nobody has made yet. */
const UNUSED_FOR_DAYS = 30

const HUNDRED = 100

/** Measures the usual way between two places that the person was given, or gives the one that was measured before. */
export async function measureWay(deps: Deps, member: Member, input: WayInput): Promise<Way> {
  const { companyId, userId: ownerId } = member
  await limitPerson(deps, WAYS, ownerId)
  const [from, to] = [openPlace(deps, member, input.from), openPlace(deps, member, input.to)]
  const { vehicleKind } = input
  const before = await withCompany(deps.db, companyId, async (tx) => {
    if (mapsStateOf(deps, await mapsSettingsOf(tx, companyId)) !== 'working') throw new ApiError(409, 'MAPS_OFF')
    return sameWay(tx, { companyId, ownerId, from, to, vehicleKind })
  })
  if (before) return wayOf(before)

  const found = await askProvider(deps, companyId, async (maps) => {
    const measured = await maps.measure(from, to, vehicleKind)
    return measured.ok ? { ...measured, provider: maps.name } : measured
  })
  if (!found) throw new ApiError(422, 'NO_WAY')
  const metres = Math.round(found.metres / HUNDRED) * HUNDRED
  const [row] = await withCompany(deps.db, companyId, (tx) =>
    tx
      .insert(mileageWay)
      .values({
        ...{ companyId, ownerId, vehicleKind, provider: found.provider, metres },
        ...{ fromPlace: from.text, fromLat: from.lat, fromLon: from.lon },
        ...{ toPlace: to.text, toLat: to.lat, toLon: to.lon },
        minutes: Math.round(found.seconds / 60),
        hasFerry: found.hasFerry,
        hasToll: found.hasToll,
      })
      .returning(),
  )
  if (!row) throw new Error('The way was not stored')
  return wayOf(row)
}

const wayOf = ({ id, metres, minutes, fromPlace, toPlace, hasFerry, hasToll }: WayRow): Way => ({
  ...{ id, metres, minutes, from: fromPlace, to: toPlace, hasFerry, hasToll },
})

const daysAgo = (days: number) => sql`now() - make_interval(days => ${days})`

const tripsOnWay = (tx: Tx) =>
  tx
    .select({ id: mileageTrip.expenseId })
    .from(mileageTrip)
    .where(and(eq(mileageTrip.companyId, mileageWay.companyId), eq(mileageTrip.wayId, mileageWay.id)))

/** The last time that this person had the same way measured. */
async function sameWay(
  tx: Tx,
  asked: { companyId: string; ownerId: string; from: OpenPlace; to: OpenPlace; vehicleKind: VehicleKind },
): Promise<WayRow | undefined> {
  const { companyId, ownerId, from, to, vehicleKind } = asked
  const [found] = await tx
    .select()
    .from(mileageWay)
    .where(
      and(
        ...[eq(mileageWay.companyId, companyId), eq(mileageWay.ownerId, ownerId)],
        eq(mileageWay.vehicleKind, vehicleKind),
        ...[eq(mileageWay.fromPlace, from.text), eq(mileageWay.fromLat, from.lat), eq(mileageWay.fromLon, from.lon)],
        ...[eq(mileageWay.toPlace, to.text), eq(mileageWay.toLat, to.lat), eq(mileageWay.toLon, to.lon)],
        gt(mileageWay.measuredAt, daysAgo(SAME_FOR_DAYS)),
        // One that nobody used is about to go. It has to be there still when the trip is saved.
        or(gt(mileageWay.measuredAt, daysAgo(UNUSED_FOR_DAYS - 1)), exists(tripsOnWay(tx))),
      ),
    )
    .orderBy(desc(mileageWay.measuredAt))
    .limit(1)
  return found
}

/** The way of this person that a trip between these places, with this kind of vehicle, can come from. */
export async function wayFor(
  tx: Tx,
  { ownerId, id, ...trip }: { ownerId: string; id: string; from: string; to: string; vehicleKind: VehicleKind },
): Promise<WayRow | undefined> {
  const [found] = await tx
    .select()
    .from(mileageWay)
    .where(
      and(
        ...[eq(mileageWay.id, id), eq(mileageWay.ownerId, ownerId), eq(mileageWay.vehicleKind, trip.vehicleKind)],
        ...[eq(mileageWay.fromPlace, trip.from), eq(mileageWay.toPlace, trip.to)],
      ),
    )
  return found
}

/** Deletes the ways that no trip came from in thirty days: their places can be somebody's home. */
export async function forgetUnusedWays(deps: Deps): Promise<void> {
  for (const { id } of await deps.authDb.select({ id: authCompany.id }).from(authCompany)) {
    try {
      await withCompany(deps.db, id, (tx) =>
        tx
          .delete(mileageWay)
          .where(
            and(
              eq(mileageWay.companyId, id),
              lte(mileageWay.measuredAt, daysAgo(UNUSED_FOR_DAYS)),
              notExists(tripsOnWay(tx)),
            ),
          ),
      )
    } catch (error) {
      // One company holds up no other. A trip that is made on such a way at this moment is one reason.
      deps.log.error({ company: id, code: errorCode(error) }, 'The unused ways of a company could not be deleted')
    }
  }
}

export function wayTasks(deps: Deps): PeriodicTask[] {
  return [{ name: 'mileage:unused-ways', everySeconds: 3_600, run: () => forgetUnusedWays(deps) }]
}
