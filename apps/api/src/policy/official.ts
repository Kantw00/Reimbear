import { convert, type PolicyPlace, todayIn } from '@reimbear/core'
import { cityById, type Language, OFFICIAL_NIGHTS_SOURCE, type OfficialRegion, officialNights } from '@reimbear/places'
import type { Member } from '../auth/guard.ts'
import type { Tx } from '../db/client.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { type Rate, rateFor } from '../rates/rates.ts'
import { accountingOf } from '../settings/service.ts'
import { type ListOutcome, matchesOf, type TakenPlace, takeList, undoList } from './places.ts'
import { roundConverted } from './rounding.ts'
import { type StoredPlace, storedPolicy } from './stored.ts'

// The amounts for hotel nights that the German Finance Ministry publishes, in the currency of a company.

/** How the history names the list. */
const SOURCE = 'official-nights'

/** Where the letter has a city only as a part of a region. */
let regions: ReadonlyMap<number, OfficialRegion> | undefined

/** The region that a city of the company is in, of those that the official list names as a whole. */
export function regionOf(cityId: number | null): OfficialRegion | null {
  regions ??= new Map(
    officialNights().flatMap(({ cityId, region }) => (cityId === null || region === null ? [] : [[cityId, region]])),
  )
  return cityId === null ? null : (regions.get(cityId) ?? null)
}

export type CompanyRate = Omit<Rate, 'source'> & { source: Rate['source'] | 'same' }

/** What a euro is worth today in the currency of the company. Null when no rate is known. */
export async function euroRate(
  tx: Tx,
  { currency, timeZone }: Pick<Awaited<ReturnType<typeof accountingOf>>, 'currency' | 'timeZone'>,
): Promise<CompanyRate | null> {
  const day = todayIn(timeZone, new Date())
  return currency === 'EUR' ? { rate: '1', day, source: 'same' } : rateFor(tx, { from: 'EUR', to: currency, day })
}

type OfficialPlace = PolicyPlace & { region: OfficialRegion | null; euros: number; amount: number }

function inCurrency(language: Language, currency: string, { rate }: CompanyRate): OfficialPlace[] {
  return officialNights().map(({ country, cityId, night, region }) => {
    const city = cityId === null ? null : cityById(cityId)
    if (cityId !== null && city === null) throw new Error(`The city ${cityId} of the official list is not known`)
    const amount = currency === 'EUR' ? night : roundConverted(convert(night, 'EUR', currency, rate), currency)
    return { country, city: city?.names[language] ?? null, cityId, region, euros: night, amount }
  })
}

/**
 * Reads the list beside what the company has. `current` is the amount of the company for the same place. `isCovered`
 * says that the company has chosen what a night costs there: for the place, or for the whole country of a city.
 */
function beside(list: readonly OfficialPlace[], places: readonly StoredPlace[]) {
  const matches = matchesOf(places, list)
  const countries = new Set(places.filter(({ city }) => city === null).map(({ country }) => country))
  return list.map((line) => {
    const current = matches.get(line)?.amount ?? null
    return { ...line, current, isCovered: current !== null || countries.has(line.country) }
  })
}

const unknownRate = () => new ApiError(404, 'RATE_UNKNOWN')

/** The whole list with its source, for somebody who decides whether to take it over. */
export async function readOfficialList(deps: Deps, { companyId }: Member, language: Language) {
  return withCompany(deps.db, companyId, async (tx) => {
    const settings = await accountingOf(tx, deps, companyId)
    const rate = await euroRate(tx, settings)
    if (rate === null) throw unknownRate()
    const { currency } = settings
    const { places } = await storedPolicy(tx, companyId)
    return {
      ...{ source: OFFICIAL_NIGHTS_SOURCE, currency, rate },
      nights: beside(inCurrency(language, currency, rate), places),
    }
  })
}

/**
 * Takes the list over. With `add`, only where the company has no amount yet: a city of a country for which it has one
 * is left out too, or France at 210 would leave Paris at 148. `rate` is the one that the person saw.
 */
export async function takeOfficialList(
  deps: Deps,
  member: Member,
  { mode, language, rate: seen }: { mode: 'add' | 'replace'; language: Language; rate: string },
): Promise<ListOutcome> {
  const { companyId } = member
  const list = await withCompany(deps.db, companyId, async (tx) => {
    const settings = await accountingOf(tx, deps, companyId)
    const rate = await euroRate(tx, settings)
    if (rate === null) throw unknownRate()
    if (rate.rate !== seen) throw new ApiError(409, 'CHANGED_MEANWHILE')
    return inCurrency(language, settings.currency, rate)
  })
  return takeList(deps, member, {
    mode,
    places: list.map(({ country, city, cityId, amount }) => ({ country, city, cityId, amount })),
    source: SOURCE,
    choose: (lines, places) => {
      if (mode === 'replace') return lines
      const covered = beside(list, places)
      return lines.filter((_, index) => covered[index]?.isCovered === false)
    },
  })
}

/** Undoes that, as far as nobody has changed what it wrote. */
export const undoOfficialList = (deps: Deps, member: Member, taken: readonly TakenPlace[]) =>
  undoList(deps, member, { taken, source: `${SOURCE}-undone` })
