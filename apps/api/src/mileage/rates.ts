import { can, todayIn } from '@reimbear/core'
import { type MileageOption, rulesOf } from '@reimbear/countries'
import { and, asc, desc, eq, lte } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { memberView, mileageRate, settingChange } from '../db/expense-schema.ts'
import { companySettings } from '../db/schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import { type CompanySettings, companyOf } from '../settings/starter.ts'
import {
  officialOptionsOn,
  ownRateOn,
  type Payer,
  type PayRule,
  payerOf,
  type RateRow,
  ruleOfOption,
  ruleOfOwnRate,
  type VehicleKind,
} from './rules.ts'

/** What is paid from a day on. `perKm` is null where the company goes back to the official rate. */
export type RateInput = { vehicleKind: VehicleKind; fromDay: string; perKm: string | null }
/** What the person saw as the rate of that day, when it is known. Null is the official rate. */
type SeenRate = { expectedPerKm?: string | null }
export type RateView = RateInput & { id: string }
/** A rate with who set the value that it has now, and when. */
export type ListedRate = RateView & { setBy: Person; setAt: string }
type Person = { id: string; name: string }
/** A decision: what a kilometre paid on its first day before it, and since. Null stands for the official rate. */
export type RateChange = {
  id: string
  vehicleKind: VehicleKind
  fromDay: string
  before: string | null
  after: string | null
  by: Person
  at: string
}

export type OfferedOption = Pick<
  MileageOption,
  'vehicle' | 'variant' | 'system' | 'purpose' | 'limits' | 'knownUntil'
> & {
  /** Null for the company's own rate, which needs no choice. */
  id: string | null
  source: 'country' | 'company'
  rule: PayRule
}

/** What a vehicle can be paid by on a day: the company's own rate for its kind, or else the options of the country. */
export async function optionsOn(
  deps: Deps,
  { companyId }: Member,
  day: string,
): Promise<{ options: OfferedOption[]; source: OfferedOption['source'] | null; checked: boolean }> {
  const payer = await withCompany(deps.db, companyId, (tx) => payerOf(tx, companyId))
  const own = (['car', 'motorcycle', 'moped', 'bicycle'] as const).flatMap((kind) => ownRateOn(payer, kind, day) ?? [])
  const ownKinds = new Set(own.map(({ vehicleKind }) => vehicleKind))
  const options: OfferedOption[] = [
    ...own.map((rate) => ({
      id: null,
      vehicle: rate.vehicleKind,
      variant: null,
      system: null,
      purpose: 'any' as const,
      source: 'company' as const,
      rule: ruleOfOwnRate(payer, rate),
      limits: { yearlyKm: null, monthlyAmount: null },
      knownUntil: null,
    })),
    ...countryOptionsOn(payer, day).filter(({ vehicle }) => !ownKinds.has(vehicle)),
  ]
  // The company's own rates come first, so one of them, if there is any, names the source.
  return { options, source: options[0]?.source ?? null, checked: rulesOf(payer.country).checked }
}

function countryOptionsOn(payer: Payer, day: string): OfferedOption[] {
  return officialOptionsOn(payer, day).map((option) => {
    const { id, vehicle, variant, system, purpose, limits, knownUntil } = option
    const rule = ruleOfOption(option)
    return { id, vehicle, variant, system, purpose, source: 'country', rule, limits, knownUntil }
  })
}

/**
 * The company's own rates, past and to come, with every decision that led to them, beside all that its country has
 * today, replaced by one of them or not.
 */
export async function listRates(
  deps: Deps,
  { companyId }: Member,
): Promise<{
  rates: ListedRate[]
  changes: RateChange[]
  country: { options: OfferedOption[]; checked: boolean }
}> {
  return withCompany(deps.db, companyId, async (tx) => {
    const payer = await payerOf(tx, companyId)
    const { changes, lastOf } = await rateHistory(tx, companyId)
    const rows = await tx
      .select()
      .from(mileageRate)
      .where(eq(mileageRate.companyId, companyId))
      .orderBy(asc(mileageRate.vehicleKind), asc(mileageRate.fromDay))
    const rates = rows.map((rate) => {
      // The row of a rate does not tell: it stays when its value is replaced.
      const last = lastOf.get(rate.id)
      if (!last) throw new Error('A rate has no change in the history')
      return { id: rate.id, ...valuesOf(rate), setBy: last.by, setAt: last.at }
    })
    const options = countryOptionsOn(payer, todayIn(payer.timeZone, new Date()))
    return { rates, changes, country: { options, checked: rulesOf(payer.country).checked } }
  })
}

/**
 * Makes the decisions of a company again in their order: what counted on the first day of each can be an older rate,
 * which its own values do not say. `lastOf` gives the last one about each rate.
 */
async function rateHistory(
  tx: Tx,
  companyId: string,
): Promise<{ changes: RateChange[]; lastOf: Map<string, RateChange> }> {
  const rows = await tx
    .select({ change: settingChange, name: memberView.name })
    .from(settingChange)
    .innerJoin(memberView, and(eq(memberView.companyId, companyId), eq(memberView.userId, settingChange.actorId)))
    .where(and(eq(settingChange.companyId, companyId), eq(settingChange.area, 'mileage-rate')))
    .orderBy(asc(settingChange.at), asc(settingChange.id))
  const rates = new Map<string, RateInput>()
  const lastOf = new Map<string, RateChange>()
  const changes = rows.map(({ change: { id, targetId, actorId, at, ...values }, name }) => {
    const [before, after] = [values.before as RateInput | null, values.after as RateInput | null]
    const rate = after ?? before
    if (targetId === null || rate === null) throw new Error('A change of a rate does not say which')
    const { vehicleKind, fromDay } = rate
    const counting = () =>
      [...rates.values()]
        .filter((one) => one.vehicleKind === vehicleKind && one.fromDay <= fromDay)
        .reduce<RateInput | null>((last, one) => (last === null || one.fromDay > last.fromDay ? one : last), null)
        ?.perKm ?? null
    const was = counting()
    if (after === null) rates.delete(targetId)
    else rates.set(targetId, after)
    const by = { id: actorId, name }
    const change = { id, vehicleKind, fromDay, before: was, after: counting(), by, at: at.toISOString() }
    lastOf.set(targetId, change)
    return change
  })
  return { changes: changes.reverse(), lastOf }
}

/**
 * Sets what a kind of vehicle is paid from a day on, or goes back to the official rate. A trip that was submitted keeps
 * what it was paid; the others are calculated again, so only an administrator decides for a day that has passed.
 *
 * `expectedPerKm` is what the person saw as the rate of the first day. When another one counts by now, nothing changes:
 * somebody else decided meanwhile, and this would undo it unseen.
 */
export async function changeRate(deps: Deps, member: Member, input: RateInput & SeenRate): Promise<RateView> {
  const { companyId, userId: actorId } = member
  const { vehicleKind, fromDay, perKm } = input
  return withCompany(deps.db, companyId, async (tx) => {
    const company = await lockRates(tx, member)
    await requireRight(tx, member, company, fromDay)
    if (perKm === null && !hasOfficialRate(company, vehicleKind, fromDay)) {
      throw new ApiError(422, 'MILEAGE_RATE_MISSING')
    }
    const [before] = await tx
      .select()
      .from(mileageRate)
      .where(and(eq(mileageRate.vehicleKind, vehicleKind), eq(mileageRate.fromDay, fromDay)))
    if (before && before.perKm === perKm) return { id: before.id, ...valuesOf(before) }
    if (input.expectedPerKm !== undefined) {
      const [counting] = await tx
        .select({ perKm: mileageRate.perKm })
        .from(mileageRate)
        .where(
          and(
            eq(mileageRate.companyId, companyId),
            eq(mileageRate.vehicleKind, vehicleKind),
            lte(mileageRate.fromDay, fromDay),
          ),
        )
        .orderBy(desc(mileageRate.fromDay))
        .limit(1)
      requireSeen(counting?.perKm ?? null, input.expectedPerKm)
    }
    const [after] = await tx
      .insert(mileageRate)
      .values({ companyId, vehicleKind, fromDay, perKm })
      .onConflictDoUpdate({
        target: [mileageRate.companyId, mileageRate.vehicleKind, mileageRate.fromDay],
        set: { perKm },
      })
      .returning()
    if (!after) throw new Error('The rate was not written')
    await tellRateChanged(tx, deps, member, { before, after })
    await recordSettingChange(tx, deps, {
      companyId,
      actorId,
      area: 'mileage-rate',
      targetId: after.id,
      before: before ? valuesOf(before) : null,
      after: valuesOf(after),
    })
    await requireRight(tx, member, company, fromDay)
    return { id: after.id, ...valuesOf(after) }
  })
}

/** Whether two rates are the same amount. `0.5` and `0.50` are, and null is the official rate. */
const isSameRate = (one: string | null, other: string | null) =>
  one === null || other === null ? one === other : Number(one) === Number(other)

/** Refuses a change of a rate that is another one than the person saw. */
function requireSeen(perKm: string | null, expected: string | null): void {
  if (!isSameRate(perKm, expected)) throw new ApiError(409, 'CHANGED_MEANWHILE')
}

/** Removes a rate, unless it is not worth `expectedPerKm` any more, which is what the person saw. */
export async function deleteRate(
  deps: Deps,
  member: Member,
  id: string,
  { expectedPerKm }: SeenRate = {},
): Promise<void> {
  const { companyId, userId: actorId } = member
  await withCompany(deps.db, companyId, async (tx) => {
    const company = await lockRates(tx, member)
    const [before] = await tx
      .delete(mileageRate)
      .where(and(eq(mileageRate.companyId, companyId), eq(mileageRate.id, id)))
      .returning()
    if (!before) throw notFound()
    // The rate comes back with the transaction.
    await requireRight(tx, member, company, before.fromDay)
    if (expectedPerKm !== undefined) requireSeen(before.perKm, expectedPerKm)
    await tellRateChanged(tx, deps, member, { before })
    await recordSettingChange(tx, deps, {
      companyId,
      actorId,
      area: 'mileage-rate',
      targetId: before.id,
      before: valuesOf(before),
      after: null,
    })
    await requireRight(tx, member, company, before.fromDay)
  })
}

/** Makes the changes of the rates of a company follow one another, so that each records the values that it replaced. */
async function lockRates(tx: Tx, member: Member): Promise<CompanySettings> {
  await tx
    .select({ companyId: companySettings.companyId })
    .from(companySettings)
    .where(eq(companySettings.companyId, member.companyId))
    .for('no key update')
  return companyOf(tx, member.companyId)
}

function hasOfficialRate(company: CompanySettings, kind: VehicleKind, day: string): boolean {
  return officialOptionsOn(company, day).some(({ vehicle }) => vehicle === kind)
}

/**
 * Refuses someone who may not change what goes from this day on. It is asked under the lock, and once more after the
 * change is recorded, which may have waited for the activity log.
 */
async function requireRight(tx: Tx, member: Member, { timeZone }: CompanySettings, fromDay: string): Promise<void> {
  const isPast = fromDay < todayIn(timeZone, new Date())
  await stillAllowed(tx, member, (may) => {
    if (!may('mileage-rate.manage')) return false
    if (isPast && !may('settings.manage')) throw new ApiError(422, 'RATE_IN_THE_PAST')
    return true
  })
}

/**
 * Tells the others who may change the rates that one did. The notice holds the values: not all of them may read the
 * history. `before` is absent for a new rate, and `after` for one that is deleted. Either is `official` where the
 * company goes back to the official rate.
 */
async function tellRateChanged(
  tx: Tx,
  deps: Deps,
  { companyId, userId: actorId }: Member,
  { before, after }: { before: RateRow | undefined; after?: RateRow },
): Promise<void> {
  const rate = after ?? before
  if (!rate) throw new Error('No rate was changed')
  const members = await tx
    .select({ userId: memberView.userId, roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.active, true)))
  await notify(tx, deps, {
    companyId,
    kind: 'mileage-rate-changed',
    to: members.filter(({ roles }) => can(roles, 'mileage-rate.manage')).map(({ userId }) => userId),
    actorId,
    data: {
      rateId: rate.id,
      vehicleKind: rate.vehicleKind,
      fromDay: rate.fromDay,
      ...(before && { before: before.perKm ?? 'official' }),
      ...(after && { after: after.perKm ?? 'official' }),
    },
  })
}

function valuesOf({ vehicleKind, fromDay, perKm }: RateRow): RateInput {
  return { vehicleKind, fromDay, perKm }
}
