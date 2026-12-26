import { and, asc, eq } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { type Created, createOnce, notFound } from '../business/ids.ts'
import { requirePlace } from '../business/limits.ts'
import type { Tx } from '../db/client.ts'
import { vehicle } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { isOption, payerOf, type VehicleKind, type VehicleRow } from './rules.ts'
import { nameWithin } from './texts.ts'

export type VehicleInput = {
  id: string
  name: string
  registration: string
  kind: VehicleKind
  optionId?: string | null
  electric?: boolean
}
export type VehicleChanges = Partial<Omit<VehicleInput, 'id' | 'kind'>> & { archived?: boolean }
export type VehicleView = Required<VehicleInput> & { archived: boolean }

/** Archived ones included: they stay, for the trips that were made with them. */
const MOST_VEHICLES = 50
const NAME_LENGTH = 100
const REGISTRATION_LENGTH = 20

export async function listVehicles(deps: Deps, { companyId, userId }: Member): Promise<VehicleView[]> {
  const rows = await withCompany(deps.db, companyId, (tx) =>
    tx.select().from(vehicle).where(eq(vehicle.ownerId, userId)).orderBy(asc(vehicle.createdAt), asc(vehicle.id)),
  )
  return rows.map(viewOf)
}

export async function createVehicle(
  deps: Deps,
  { companyId, userId }: Member,
  input: VehicleInput,
): Promise<{ created: Created; vehicle: VehicleView }> {
  const { id, kind, optionId = null, electric = false } = input
  const name = nameWithin(input.name, NAME_LENGTH)
  const registration = nameWithin(input.registration, REGISTRATION_LENGTH)
  return withCompany(deps.db, companyId, async (tx) => {
    const created = await createOnce(tx, { table: vehicle, id, ownerId: userId }, async (tx) => {
      const own = and(eq(vehicle.companyId, companyId), eq(vehicle.ownerId, userId))
      await requirePlace(tx, vehicle, own, { of: `${companyId}:${userId}`, most: MOST_VEHICLES })
      await checkOption(tx, companyId, kind, optionId)
      await tx.insert(vehicle).values({ id, companyId, ownerId: userId, name, registration, kind, optionId, electric })
    })
    const stored = await ownVehicle(tx, userId, id)
    if (!stored) throw new Error('The vehicle was not written')
    if (created === 'created') {
      const event = { companyId, actorId: userId, targetId: stored.id }
      await deps.audit.recordEvent(tx, { ...event, action: 'vehicle.created', data: { optionId, electric } })
    }
    return { created, vehicle: viewOf(stored) }
  })
}

/** Changes a vehicle. The event says which fields changed, without the name or the registration, which name a person. */
export async function changeVehicle(
  deps: Deps,
  { companyId, userId }: Member,
  id: string,
  changes: VehicleChanges,
): Promise<VehicleView> {
  const texts = {
    ...(changes.name !== undefined && { name: nameWithin(changes.name, NAME_LENGTH) }),
    ...(changes.registration !== undefined && {
      registration: nameWithin(changes.registration, REGISTRATION_LENGTH),
    }),
  }
  return withCompany(deps.db, companyId, async (tx) => {
    const [row] = await tx
      .select()
      .from(vehicle)
      .where(and(eq(vehicle.id, id), eq(vehicle.ownerId, userId)))
      .for('no key update')
    if (!row) throw notFound()
    const before = viewOf(row)
    const after: VehicleView = { ...before, ...changes, ...texts }
    const fields = (['name', 'registration', 'optionId', 'electric', 'archived'] as const).filter(
      (field) => after[field] !== before[field],
    )
    if (fields.length === 0) return before

    if (fields.includes('optionId')) await checkOption(tx, companyId, row.kind, after.optionId)
    const { name, registration, optionId, electric, archived } = after
    const archivedAt = archived ? (row.archivedAt ?? new Date()) : null
    await tx
      .update(vehicle)
      .set({ name, registration, optionId, electric, archivedAt })
      .where(and(eq(vehicle.companyId, companyId), eq(vehicle.id, row.id)))
    await deps.audit.recordEvent(tx, {
      companyId,
      actorId: userId,
      action: 'vehicle.changed',
      targetId: row.id,
      data: {
        fields,
        before: { optionId: before.optionId, electric: before.electric },
        after: { optionId, electric },
      },
    })
    return after
  })
}

/** A vehicle of this person, archived or not. */
export async function ownVehicle(tx: Tx, ownerId: string, id: string): Promise<VehicleRow | undefined> {
  const [row] = await tx
    .select()
    .from(vehicle)
    .where(and(eq(vehicle.id, id), eq(vehicle.ownerId, ownerId)))
  return row
}

async function checkOption(tx: Tx, companyId: string, kind: VehicleKind, optionId: string | null): Promise<void> {
  if (optionId === null) return
  const { country } = await payerOf(tx, companyId)
  if (!isOption(country, kind, optionId)) throw new ApiError(422, 'MILEAGE_OPTION_UNKNOWN')
}

function viewOf({ id, name, registration, kind, optionId, electric, archivedAt }: VehicleRow): VehicleView {
  return { id, name, registration, kind, optionId, electric, archived: archivedAt !== null }
}
