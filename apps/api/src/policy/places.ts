import { randomUUID } from 'node:crypto'
import { isSameCity, type PolicyPlace } from '@reimbear/core'
import { cityByName, type Language } from '@reimbear/places'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { policyAmount } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { changeSettings, tellApprovalRulesChanged, wasMadeBy } from '../settings/change.ts'
import { touchPolicy } from './changed.ts'
import { countryNamed } from './country-names.ts'
import {
  canBeRead,
  isAmount,
  nameOf,
  type ReadPlace,
  readPlace,
  readPlaces,
  refuseAny,
  requireCountries,
} from './inputs.ts'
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
export function matchesOf<Line extends PolicyPlace>(places: readonly StoredPlace[], list: readonly Line[]) {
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

type PlaceRow = ReadPlace & { id: string; amount: number }
const rowOf = (companyId: string, { id, amount, country, city, cityId, cityKey }: PlaceRow) => ({
  ...{ id, companyId, subject: 'night' as const, amount },
  ...{ country, city, cityId, cityKey },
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

/** A place that a list wrote: the amount that was there, or null for one that is new, and the one that is there now. */
export type TakenPlace = { id: string; before: number | null; amount: number }
export type ListOutcome = { added: number; changed: number; unchanged: number; taken: TakenPlace[] }

export type ListedPlace = NewPlace & {
  /** The amount that the person saw there, and null where they saw none. */
  expectedAmount?: number | null | undefined
}

type List = {
  mode: 'add' | 'replace'
  places: readonly ListedPlace[]
  /** Where the list comes from, for the history. A list without one was typed or pasted. */
  source?: string
  /** Leaves out lines by what the company has. */
  choose?: <Line extends PolicyPlace>(lines: Line[], places: readonly StoredPlace[]) => Line[]
}

/**
 * Takes a whole list. A place that the company has already keeps its amount with `add`, and gets that of the list with
 * `replace`. Those that are not in the list always stay. When a place is not as the person saw it, nothing is changed,
 * and the answer names it.
 */
export async function takeList(
  deps: Deps,
  member: Member,
  { mode, places: sent, source, choose = (lines) => lines }: List,
): Promise<ListOutcome> {
  const { companyId } = member
  requireCountries(sent.map(({ country }) => country))
  refuseAny('AMOUNT_INVALID', sent.filter(({ amount }) => !isAmount(amount)).map(nameOf))
  const read = readPlaces(sent)
  const list = sent.flatMap(({ amount, expectedAmount }, index) => {
    const place = read[index]
    return place ? [{ ...place, amount, expectedAmount }] : []
  })
  const seen = placesOf<PolicyPlace>([])
  const twice = list.filter((place) => {
    if (seen.find(place)) return true
    seen.add(place)
    return false
  })
  refuseAny('PLACE_TWICE', twice.map(nameOf))
  return changePlaces(deps, member, async (tx, { places }) => {
    const lines = choose(list, places)
    const matches = matchesOf(places, lines)
    const overtaken = lines.filter((line) => {
      const now = matches.get(line)?.amount ?? null
      // One that has the amount already is what was wanted, such as when an answer was lost.
      return line.expectedAmount !== undefined && now !== line.expectedAmount && now !== line.amount
    })
    if (overtaken.length > 0) throw new ApiError(409, 'CHANGED_MEANWHILE', { what: overtaken.map(nameOf) })
    const added = lines.flatMap((line) => (matches.has(line) ? [] : [{ ...line, id: randomUUID() }]))
    const changed = lines.flatMap((line) => {
      const { amount } = line
      const before = matches.get(line)
      return mode === 'replace' && before && before.amount !== amount ? [{ before, amount }] : []
    })
    const outcome = {
      added: added.length,
      changed: changed.length,
      unchanged: list.length - added.length - changed.length,
      taken: [
        ...added.map(({ id, amount }) => ({ id, before: null, amount })),
        ...changed.map(({ before, amount }) => ({ id: before.id, before: before.amount, amount })),
      ],
    }
    if (places.length + added.length > MOST_PLACES) throw new ApiError(409, 'LIMIT_REACHED')
    if (added.length + changed.length === 0) return { result: outcome }

    const rows = [
      ...added.map((place) => rowOf(companyId, place)),
      ...changed.map(({ before, amount }) => rowOf(companyId, { ...readPlace(before), id: before.id, amount })),
    ]
    await writePlaces(tx, rows)
    return {
      result: outcome,
      log: {
        before: { places: changed.map(({ before }) => shown(before)) },
        after: {
          ...(source !== undefined && { source }),
          places: [...changed.map(({ before, amount }) => shown({ ...before, amount })), ...added.map(shown)],
        },
      },
    }
  })
}

/** Writes many places at once: new ones, and the amounts of those that are there. */
async function writePlaces(tx: Tx, rows: ReturnType<typeof rowOf>[]): Promise<void> {
  for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
    await tx
      .insert(policyAmount)
      .values(rows.slice(start, start + ROWS_AT_ONCE))
      .onConflictDoUpdate({
        target: [policyAmount.companyId, policyAmount.id],
        set: { amount: sql`excluded.amount` },
      })
  }
}

/**
 * Takes a list out again that was taken over: what it added goes, and what it changed has its old amount back. What
 * somebody changed or removed since stays as it is, and is only counted.
 */
export async function undoList(
  deps: Deps,
  member: Member,
  { taken, source }: { taken: readonly TakenPlace[]; source: string },
): Promise<{ undone: number; left: number }> {
  const { companyId } = member
  return changePlaces(deps, member, async (tx, { places }) => {
    const byId = new Map(places.map((place) => [place.id, place]))
    const gone: StoredPlace[] = []
    const restored: { from: StoredPlace; to: StoredPlace }[] = []
    let left = 0
    for (const { id, before, amount } of new Map(taken.map((each) => [each.id.toLowerCase(), each])).values()) {
      const place = byId.get(id.toLowerCase())
      // Somebody undid it by hand, or an answer was lost.
      if ((place?.amount ?? null) === before) continue
      if (place?.amount !== amount) left += 1
      else if (before === null) gone.push(place)
      else restored.push({ from: place, to: { ...place, amount: before } })
    }
    const undone = gone.length + restored.length
    if (undone === 0) return { result: { undone, left } }
    if (gone.length > 0) await deletePlaces(tx, companyId, gone)
    await writePlaces(
      tx,
      restored.map(({ to }) => rowOf(companyId, { ...readPlace(to), id: to.id, amount: to.amount })),
    )
    return {
      result: { undone, left },
      log: {
        before: { places: [...restored.map(({ from }) => shown(from)), ...gone.map(shown)] },
        after: { source, places: restored.map(({ to }) => shown(to)) },
      },
    }
  })
}

async function deletePlaces(tx: Tx, companyId: string, places: readonly StoredPlace[]): Promise<void> {
  const ids = places.map(({ id }) => id)
  await tx
    .delete(policyAmount)
    .where(and(eq(policyAmount.companyId, companyId), inArray(policyAmount.id, ids), isNull(policyAmount.teamId)))
}

/** Removes many places at once, such as the cities of a region. Those that are gone already count too. */
export async function removePlaces(
  deps: Deps,
  member: Member,
  sent: readonly { id: string; expectedAmount: number }[],
): Promise<{ removed: number }> {
  return changePlaces(deps, member, async (tx, { places }) => {
    const byId = new Map(places.map((place) => [place.id, place]))
    const gone = sent.flatMap(({ id, expectedAmount }) => {
      const place = byId.get(id.toLowerCase())
      if (place) requireSeen(place, expectedAmount)
      return place ? [place] : []
    })
    if (gone.length === 0) return { result: { removed: 0 } }
    await deletePlaces(tx, member.companyId, gone)
    return {
      result: { removed: gone.length },
      log: { before: { places: gone.map(shown) }, after: { places: [] } },
    }
  })
}

export type PastedLine = { country: string; city: string }
type ReadLine = PolicyPlace & {
  /** What keeps the line from being a place: its country or its city, or that a line before it is about the same place. */
  problem: 'country' | 'city' | 'twice' | null
  /** The amount that the company has there. */
  current: number | null
}

/**
 * Finds the places that the lines of a spreadsheet name: a country by its name or its code, and a city in the list of
 * cities. A city that the list does not have stays as it was typed. Nothing is changed.
 */
export async function readLines(
  deps: Deps,
  { companyId }: Member,
  { language, lines }: { language: Language; lines: readonly PastedLine[] },
): Promise<ReadLine[]> {
  const { places } = await withCompany(deps.db, companyId, (tx) => storedPolicy(tx, companyId))
  const seen = placesOf<PolicyPlace>([])
  const read = lines.map((line): Omit<ReadLine, 'current'> => {
    const place = placeIn(line, language)
    if (place.country === null) return { ...place, problem: 'country' }
    if (!canBeRead(place)) return { ...place, problem: 'city' }
    if (seen.find(place)) return { ...place, problem: 'twice' }
    seen.add(place)
    return { ...place, problem: null }
  })
  const matches = matchesOf(
    places,
    read.filter(({ problem }) => problem === null),
  )
  return read.map((line) => ({ ...line, current: matches.get(line)?.amount ?? null }))
}

function placeIn({ city: typed, country: named }: PastedLine, language: Language): PolicyPlace {
  const city = typed.trim() || null
  const country = countryNamed(named)
  // A name that only one city in the world has needs no country.
  const found = city !== null && (country !== null || named.trim() === '') ? cityByName(city, country) : null
  if (found) return { country: found.country, city: found.names[language], cityId: found.id }
  return { country, city, cityId: null }
}
