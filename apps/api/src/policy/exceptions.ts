import { isSameCity, type LimitUnit, type PolicyException, type PolicyPlace, type TravelClass } from '@reimbear/core'
import { and, eq, isNull } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { category, policyAmount, team } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { changeSettings, tellApprovalRulesChanged, wasMadeBy } from '../settings/change.ts'
import { levelOf, touchPolicy } from './changed.ts'
import { type ReadPlace, readPlace, refuseAny, requireCountries } from './inputs.ts'
import { isUsed } from './places.ts'
import { isSameLimit, type StoredException, type StoredPolicy, storedPolicy } from './stored.ts'

// What a team has in place of an amount or a class for everybody.

const MOST_EXCEPTIONS = 2_000

/** As it is sent: only what the subject needs. */
export type NewException = { id: string; teamId: string; subject: PolicyException['subject'] } & Partial<
  PolicyPlace & { categoryId: string; unit: LimitUnit; amount: number; travelClass: TravelClass }
>

export type ExceptionChange = Partial<{ amount: number; travelClass: TravelClass }>
type Seen = Partial<{ expectedAmount: number; expectedClass: TravelClass }>

async function changeExceptions<T>(
  deps: Deps,
  member: Member,
  change: (
    tx: Tx,
    stored: StoredPolicy,
  ) => Promise<{ result: T; log?: { of: StoredException; before: unknown; after: unknown } }>,
): Promise<T> {
  const { companyId, userId: actorId } = member
  return changeSettings(
    deps,
    member,
    (may) => may('settings.manage'),
    async (tx) => {
      const stored = await storedPolicy(tx, companyId)
      const { result, log } = await change(tx, stored)
      if (log) {
        const { of, ...values } = log
        await touchPolicy(tx, companyId)
        if (levelOf(stored.sheet, of) === 'block') await tellApprovalRulesChanged(tx, deps, member)
        await recordSettingChange(tx, deps, { companyId, actorId, area: 'rule', targetId: of.id, ...values })
      }
      return result
    },
  )
}

/** Adds what a team has in place of a rule, once: false when the same person made it before under the same id. */
export async function addException(deps: Deps, member: Member, sent: NewException): Promise<boolean> {
  const { companyId } = member
  const id = sent.id.toLowerCase()
  return changeExceptions(deps, member, async (tx, { sheet, exceptions }) => {
    if (await wasMadeBy(tx, member, { area: 'rule', id, isThere: await isUsed(tx, companyId, id) })) {
      return { result: false }
    }
    const { cityKey, ...exception } = readException(sent, id)
    await requireTeam(tx, companyId, exception.teamId)
    if (exception.categoryId !== null) {
      if (!sheet.limits.some((limit) => isSameLimit(limit, exception)))
        refuseAny('UNKNOWN_LIMIT', [exception.categoryId])
      await requireInUse(tx, companyId, exception.categoryId)
    }
    if (exceptions.some((each) => isSameRule(each, exception))) throw new ApiError(409, 'EXCEPTION_EXISTS')
    if (exceptions.length >= MOST_EXCEPTIONS) throw new ApiError(409, 'LIMIT_REACHED')
    await tx.insert(policyAmount).values({ companyId, ...exception, cityKey })
    return { result: true, log: { of: exception, before: null, after: shown(exception) } }
  })
}

function readException(sent: NewException, id: string): StoredException & Pick<ReadPlace, 'cityKey'> {
  const { subject, country = null, city = null, cityId = null } = sent
  requireCountries([country])
  return {
    ...{ id, subject, teamId: sent.teamId.toLowerCase() },
    ...readPlace({ country, city, cityId }),
    categoryId: sent.categoryId?.toLowerCase() ?? null,
    unit: sent.unit ?? null,
    amount: sent.amount ?? null,
    travelClass: sent.travelClass ?? null,
  }
}

/** A team has one answer for each rule. */
function isSameRule(one: StoredException, other: StoredException): boolean {
  const isSamePlace = one.city === null && other.city === null ? one.country === other.country : isSameCity(one, other)
  return (
    one.teamId === other.teamId &&
    one.subject === other.subject &&
    one.categoryId === other.categoryId &&
    one.unit === other.unit &&
    isSamePlace
  )
}

async function requireTeam(tx: Tx, companyId: string, teamId: string): Promise<void> {
  const isThere = and(eq(team.companyId, companyId), eq(team.id, teamId), isNull(team.archivedAt))
  if ((await tx.$count(team, isThere)) === 0) refuseAny('UNKNOWN_TEAM', [teamId])
}

/** The limit of a category that was archived stays, and gets nothing new. */
async function requireInUse(tx: Tx, companyId: string, categoryId: string): Promise<void> {
  const isThere = and(eq(category.companyId, companyId), eq(category.id, categoryId), isNull(category.archivedAt))
  if ((await tx.$count(category, isThere)) === 0) refuseAny('UNKNOWN_CATEGORY', [categoryId])
}

/** Changes the amount, or the class of a flight. The team and the rule stay. */
export async function changeException(
  deps: Deps,
  member: Member,
  sent: { id: string } & ExceptionChange & Seen,
): Promise<StoredException> {
  return changeExceptions(deps, member, async (tx, { exceptions }) => {
    const exception = exceptionWith(exceptions, sent.id)
    const { amount, travelClass } = exception
    // It has the one or the other, by its subject.
    if ((sent.amount !== undefined && amount === null) || (sent.travelClass !== undefined && travelClass === null)) {
      throw new ApiError(400, 'INVALID_REQUEST')
    }
    const values = { amount: sent.amount ?? amount, travelClass: sent.travelClass ?? travelClass }
    if (values.amount === amount && values.travelClass === travelClass) return { result: exception }
    requireSeen(exception, sent)
    await tx.update(policyAmount).set(values).where(rowWith(member.companyId, exception.id))
    const next = { ...exception, ...values }
    return { result: next, log: { of: exception, before: shown(exception), after: shown(next) } }
  })
}

export async function removeException(deps: Deps, member: Member, sent: { id: string } & Seen): Promise<void> {
  return changeExceptions(deps, member, async (tx, { exceptions }) => {
    const exception = exceptionWith(exceptions, sent.id)
    requireSeen(exception, sent)
    await tx.delete(policyAmount).where(rowWith(member.companyId, exception.id))
    return { result: undefined, log: { of: exception, before: shown(exception), after: null } }
  })
}

const rowWith = (companyId: string, id: string) => and(eq(policyAmount.companyId, companyId), eq(policyAmount.id, id))

function exceptionWith(exceptions: readonly StoredException[], id: string): StoredException {
  const exception = exceptions.find((each) => each.id === id.toLowerCase())
  if (!exception) throw notFound()
  return exception
}

function requireSeen({ amount, travelClass }: StoredException, { expectedAmount, expectedClass }: Seen): void {
  if ((expectedAmount ?? amount) !== amount || (expectedClass ?? travelClass) !== travelClass) {
    throw new ApiError(409, 'CHANGED_MEANWHILE')
  }
}

/** Without what its subject does not need. */
const shown = ({ id: _, ...exception }: StoredException) =>
  Object.fromEntries(Object.entries(exception).filter(([, value]) => value !== null))
