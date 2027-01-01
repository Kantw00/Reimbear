import { isSameCity, type PolicyPlace } from '@reimbear/core'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { policyAmount } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { changeSettings, tellApprovalRulesChanged, wasMadeBy } from '../settings/change.ts'
import { touchPolicy } from './changed.ts'
import { isAmount, nameOf, type ReadPlace, readPlace, readPlaces, refuseAny, requireCountries } from './inputs.ts'
import { type StoredPlace, type StoredPolicy, storedPolicy } from './stored.ts'

// The amounts for a night in a hotel, by city and by country, and the one for everywhere else.

/** As many as a company has at most, and as many as a list holds that is sent at once. */
export const MOST_PLACES = 2_000
/** A row has fourteen values, and a statement takes 65,535. */
const ROWS_AT_ONCE = 1_000

type NewPlace = PolicyPlace & { amount: number }

/** Finds the place that is the same as another one, without going through the whole list for each. */
function placesOf<Place extends PolicyPlace>(places: readonly Place[]) {
  const byId = new Map<number, Place>()
  const byName = new Map<string, Place[]>()
  // The same names have the same key, and `isSameCity` then compares two of them as everything else does.
  const keyOf = (place: PolicyPlace) => {
    const { cityKey } = readPlace(place)
    return `${place.country ?? ''}|${cityKey ?? ''}`
  }
  const add = (place: Place) => {
    if (place.cityId !== null) byId.set(place.cityId, place)
    byName.set(keyOf(place), [...(byName.get(keyOf(place)) ?? []), place])
  }
  places.forEach(add)
  const withNumberOf = (place: PolicyPlace): Place | undefined =>
    place.cityId === null ? undefined : byId.get(place.cityId)
  const withNameOf = (place: PolicyPlace, except?: ReadonlySet<Place>): Place | undefined =>
    byName
      .get(keyOf(place))
      ?.find((each) => !except?.has(each) && (place.city === null ? each.city === null : isSameCity(each, place)))
  const find = (place: PolicyPlace): Place | undefined => withNumberOf(place) ?? withNameOf(place)
  return { add, find, withNumberOf, withNameOf }
}

/**
 * The stored place that each line of a list is about. None is that of two lines: of two cities of one name, only one can
 * be the city that was typed, and the other is new. A number leaves no doubt, so all of them are looked for first.
 */
function matchesOf<Line extends PolicyPlace>(places: readonly StoredPlace[], list: readonly Line[]) {
  const { withNumberOf, withNameOf } = placesOf(places)
  const matches = new Map<Line, StoredPlace>()
  const taken = new Set<StoredPlace>()
  for (const find of [withNumberOf, withNameOf]) {
    for (const line of list) {
      const place = matches.has(line) ? undefined : find(line, taken)
      if (!place) continue
      matches.set(line, place)
      taken.add(place)
    }
  }
  return matches
}

/** Every change of the places goes through here: under the lock of the settings, and told when a rule blocks. */
async function changePlaces<T>(
  deps: Deps,
  member: Member,
  change: (tx: Tx, stored: StoredPolicy) => Promise<{ result: T; log?: Log }>,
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
        await touchPolicy(tx, companyId)
        if (stored.sheet.hotels.level === 'block') await tellApprovalRulesChanged(tx, deps, member)
        await recordSettingChange(tx, deps, { companyId, actorId, area: 'rule', ...log })
      }
      return result
    },
  )
}
type Log = { targetId?: string; before: unknown; after: unknown }

const rowOf = (companyId: string, { id, amount, ...place }: ReadPlace & { id?: string; amount: number }) => ({
  ...(id !== undefined && { id }),
  ...{ companyId, subject: 'night' as const, amount },
  ...place,
})
const shown = ({ country, city, cityId, amount }: PolicyPlace & { amount: number }) => ({
  ...{ subject: 'night', country, city, cityId, amount },
})

/** Adds a place, once: false when the same person made it before under the same id. */
export async function addPlace(deps: Deps, member: Member, sent: NewPlace & { id: string }): Promise<boolean> {
  const { companyId } = member
  const id = sent.id.toLowerCase()
  return changePlaces(deps, member, async (tx, { places }) => {
    if (await wasMadeBy(tx, member, { area: 'rule', id, isThere: await isUsed(tx, companyId, id) })) {
      return { result: false }
    }
    requireCountries([sent.country])
    const place = { ...readPlace(sent), id, amount: sent.amount }
    if (placesOf(places).find(place)) throw new ApiError(409, 'PLACE_EXISTS')
    if (places.length >= MOST_PLACES) throw new ApiError(409, 'LIMIT_REACHED')
    await tx.insert(policyAmount).values(rowOf(companyId, place))
    return { result: true, log: { targetId: id, before: null, after: shown(place) } }
  })
}

/** Whether an amount of the policy has the id, whatever it is for. */
export async function isUsed(tx: Tx, companyId: string, id: string): Promise<boolean> {
  return (await tx.$count(policyAmount, and(eq(policyAmount.companyId, companyId), eq(policyAmount.id, id)))) > 0
}

export async function changePlace(
  deps: Deps,
  member: Member,
  sent: { id: string; amount: number; expectedAmount?: number | undefined },
): Promise<StoredPlace> {
  return changePlaces(deps, member, async (tx, { places }) => {
    const place = placeWith(places, sent.id)
    const { amount } = sent
    if (place.amount === amount) return { result: place }
    requireSeen(place, sent.expectedAmount)
    await tx.update(policyAmount).set({ amount }).where(generalRow(member.companyId, place.id))
    const next = { ...place, amount }
    return { result: next, log: { targetId: place.id, before: shown(place), after: shown(next) } }
  })
}

export async function removePlace(
  deps: Deps,
  member: Member,
  sent: { id: string; expectedAmount?: number | undefined },
): Promise<void> {
  return changePlaces(deps, member, async (tx, { places }) => {
    const place = placeWith(places, sent.id)
    requireSeen(place, sent.expectedAmount)
    await tx.delete(policyAmount).where(generalRow(member.companyId, place.id))
    return { result: undefined, log: { targetId: place.id, before: shown(place), after: null } }
  })
}

const generalRow = (companyId: string, id: string) =>
  and(eq(policyAmount.companyId, companyId), eq(policyAmount.id, id), isNull(policyAmount.teamId))

function placeWith(places: readonly StoredPlace[], id: string): StoredPlace {
  const place = places.find((each) => each.id === id.toLowerCase())
  if (!place) throw notFound()
  return place
}

function requireSeen({ amount }: StoredPlace, expected: number | undefined): void {
  if (expected !== undefined && expected !== amount) throw new ApiError(409, 'CHANGED_MEANWHILE')
}

export type ListOutcome = { added: number; changed: number; unchanged: number }

/**
 * Takes a whole list. A place that the company has already keeps its amount with `add`, and gets that of the list with
 * `replace`. Those that are not in the list always stay.
 */
export async function takeList(
  deps: Deps,
  member: Member,
  { mode, places: sent }: { mode: 'add' | 'replace'; places: readonly NewPlace[] },
): Promise<ListOutcome> {
  const { companyId } = member
  requireCountries(sent.map(({ country }) => country))
  refuseAny('AMOUNT_INVALID', sent.filter(({ amount }) => !isAmount(amount)).map(nameOf))
  const read = readPlaces(sent)
  const list = sent.flatMap(({ amount }, index) => {
    const place = read[index]
    return place ? [{ ...place, amount }] : []
  })
  const seen = placesOf<PolicyPlace>([])
  const twice = list.filter((place) => {
    if (seen.find(place)) return true
    seen.add(place)
    return false
  })
  refuseAny('PLACE_TWICE', twice.map(nameOf))
  return changePlaces(deps, member, async (tx, { places }) => {
    const matches = matchesOf(places, list)
    const added = list.filter((line) => !matches.has(line))
    const changed = list.flatMap((line) => {
      const { amount } = line
      const before = matches.get(line)
      return mode === 'replace' && before && before.amount !== amount ? [{ before, amount }] : []
    })
    const outcome = {
      added: added.length,
      changed: changed.length,
      unchanged: list.length - added.length - changed.length,
    }
    if (places.length + added.length > MOST_PLACES) throw new ApiError(409, 'LIMIT_REACHED')
    if (added.length + changed.length === 0) return { result: outcome }

    const rows = [
      ...added.map((place) => rowOf(companyId, place)),
      ...changed.map(({ before, amount }) => rowOf(companyId, { ...readPlace(before), id: before.id, amount })),
    ]
    for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
      await tx
        .insert(policyAmount)
        .values(rows.slice(start, start + ROWS_AT_ONCE))
        .onConflictDoUpdate({
          target: [policyAmount.companyId, policyAmount.id],
          set: { amount: sql`excluded.amount` },
        })
    }
    return {
      result: outcome,
      log: {
        before: { places: changed.map(({ before }) => shown(before)) },
        after: {
          places: [...changed.map(({ before, amount }) => shown({ ...before, amount })), ...added.map(shown)],
        },
      },
    }
  })
}
