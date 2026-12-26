import type { Language, Point } from '@reimbear/maps'
import { sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { parseName } from '../auth/names.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { decryptSecret, deriveKey, encryptSecret } from '../crypto/secrets.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { askProvider, limitPerson } from './ask.ts'
import { mapsSettingsOf, mapsStateOf } from './settings.ts'

/** What stands for a place, beside what the person is shown of it. */
export type Place = { place: string; text: string; name: string; detail: string }
/** What only the server can read in it. */
export type OpenPlace = Point & { text: string }

const PROPOSALS: RateLimitRule = { name: 'mileage:places', max: 60, windowSeconds: 60 }
/** Fewer letters mean anything. */
const SHORTEST_TEXT = 3
const LAST_PLACES = 8
const GOOD_FOR_MS = 86_400_000

/**
 * The places that a text can mean, the best first. For less than three characters, those of the person's last trips,
 * without asking anybody.
 */
export async function suggestPlaces(
  deps: Deps,
  member: Member,
  { text = '', language }: { text?: string; language: Language },
): Promise<Place[]> {
  const typed = text.trim()
  if ([...typed].length < SHORTEST_TEXT) return lastPlaces(deps, member)
  await limitPerson(deps, PROPOSALS, member.userId)
  const answer = await askProvider(deps, member.companyId, (maps, country) =>
    maps.suggest(typed, { language, country }),
  )
  return (answer?.places ?? []).flatMap(({ text: found, name, detail, lat, lon }) => {
    // A trip has to have the very text of its place, so one that a trip could not keep is not proposed.
    const text = parseName(found)
    return text === null ? [] : [{ place: closePlace(deps, member, { text, lat, lon }), text, name, detail }]
  })
}

/** Those of the trips whose way was measured: of any other, only the text is known, and not where it is. */
async function lastPlaces(deps: Deps, member: Member): Promise<Place[]> {
  const { companyId, userId } = member
  const rows = await withCompany(deps.db, companyId, async (tx) => {
    if (mapsStateOf(deps, await mapsSettingsOf(tx, companyId)) !== 'working') throw new ApiError(409, 'MAPS_OFF')
    const found = await tx.execute<OpenPlace>(sql`
      select text, lat, lon from (
        select distinct on (p.text) p.text, p.lat, p.lon, e.created_at
        from app.mileage_trip t
        join app.expense e on e.company_id = t.company_id and e.id = t.expense_id
        join app.mileage_way w on w.company_id = t.company_id and w.id = t.way_id
        cross join lateral (values
          (w.from_place, w.from_lat, w.from_lon), (w.to_place, w.to_lat, w.to_lon)
        ) as p (text, lat, lon)
        where t.company_id = ${companyId} and t.owner_id = ${userId} and e.withdrawn_at is null
        order by p.text, e.created_at desc
      ) as places
      order by created_at desc, text limit ${LAST_PLACES}`)
    return found.rows
  })
  return rows.map(({ text, lat, lon }) => {
    const [name = text, ...rest] = text.split(', ')
    return { place: closePlace(deps, member, { text, lat, lon }), text, name, detail: rest.join(', ') }
  })
}

const placeKey = ({ config }: Deps) => deriveKey(config.secretKey, 'mileage-place')
const contextOf = ({ companyId, userId }: Member) => `mileage.place|${companyId}|${userId}`

/** Closes a place so that the client can bring it back, and nobody can make or change one. */
function closePlace(deps: Deps, member: Member, { text, lat, lon }: OpenPlace): string {
  const content = JSON.stringify({ text, lat, lon, until: Date.now() + GOOD_FOR_MS })
  return encryptSecret(placeKey(deps), content, contextOf(member))
}

/** Opens a place that this server gave to this person in this company, less than a day ago. */
export function openPlace(deps: Deps, member: Member, closed: string): OpenPlace {
  const unknown = () => new ApiError(422, 'UNKNOWN_PLACE')
  let content: string
  try {
    content = decryptSecret(placeKey(deps), closed, contextOf(member))
  } catch {
    throw unknown()
  }
  // The server wrote it.
  const { until, ...place } = JSON.parse(content) as OpenPlace & { until: number }
  if (until <= Date.now()) throw unknown()
  return place
}
