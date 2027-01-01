import { type Position, straightLineKm } from '@reimbear/core'
import { plainForms } from '../src/plain.ts'

/** A town with the names that would be shown for it, and all those under which it would be found. */
export type Town = Position & {
  id: string
  country: string
  region: string
  people: number
  shown: readonly string[]
  all: readonly string[]
}

/** Two entries of the same name in one region that are nearer than this are the same city. */
const SAME_KM = 15
/** Berlin is the capital, although a village of 520 people has the name too. A town with a tenth of its people counts. */
const SHARE = 0.1

/** Kansas City is a city in Missouri, and another one beside it in Kansas. */
export const isSameCity = (one: Omit<Town, 'shown' | 'all'>, other: Omit<Town, 'shown' | 'all'>): boolean =>
  one.country === other.country && one.region === other.region && straightLineKm(one, other) <= SAME_KM

/** Finds the other towns that have a name of a town, large enough that somebody can mean them. */
export function namesakesIn(towns: Iterable<Town>) {
  const byShown = new Map<string, Town[]>()
  const byAny = new Map<string, Town[]>()
  const add = (to: Map<string, Town[]>, names: readonly string[], town: Town) => {
    for (const form of new Set(names.flatMap(plainForms))) {
      const same = to.get(form)
      if (same) same.push(town)
      else to.set(form, [town])
    }
  }
  for (const town of towns) {
    add(byShown, town.shown, town)
    add(byAny, town.all, town)
  }
  const others = (from: Map<string, Town[]>, form: string, town: Town) =>
    (from.get(form) ?? []).filter(
      (one) => one.id !== town.id && one.people >= town.people * SHARE && !isSameCity(one, town),
    )
  return {
    /** Those that would be shown with the same name. */
    shown: (town: Town): Town[] => [
      ...new Set([...new Set(town.shown.flatMap(plainForms))].flatMap((form) => others(byShown, form, town))),
    ],
    /** The names by which such another one is found with one of the names of the town, as the other one spells them. */
    names: (town: Town, counts: (other: Town) => boolean): string[] => {
      const forms = new Set(town.all.flatMap(plainForms))
      const found = new Set([...forms].flatMap((form) => others(byAny, form, town).filter(counts)))
      const names = [...found].flatMap(({ all }) => all.filter((name) => plainForms(name).some((it) => forms.has(it))))
      return [...new Map(names.map((name) => [name.toLowerCase(), name])).values()].sort()
    },
  }
}
