import { LANGUAGES, type Language } from '@reimbear/places'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { Member } from '../auth/guard.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { memberOf } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { memberView } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { limitPerson } from '../maps/ask.ts'
import { accountingOf } from '../settings/service.ts'
import { cityOf, nightAt, ownPlaces, searchPlaces } from './find-places.ts'
import * as schema from './schemas.ts'
import { countedPolicy, storedPolicy, teamOf } from './stored.ts'
import { type TripAsked, tripFor } from './trip.ts'

/** A search asks at each pause in the typing. Nobody types or reads as fast as this. */
const SEARCHES: RateLimitRule = { name: 'policy:places', max: 120, windowSeconds: 60 }
const TRIPS: RateLimitRule = { name: 'policy:trip', max: 120, windowSeconds: 60 }

type InLanguage = { language?: Language }

/** The language that was asked for, or else that of the account of the person. */
export async function languageFor(tx: Tx, { companyId, userId }: Member, asked?: Language): Promise<Language> {
  if (asked !== undefined) return asked
  const [found] = await tx
    .select({ locale: memberView.locale })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.userId, userId)))
  return found?.locale ?? LANGUAGES[0]
}

/** Adds what somebody reads before they buy: the places, and what counts for a trip to one. */
export function tripRoutes(app: FastifyInstance, deps: Deps): void {
  app.get<{ Querystring: InLanguage & { q?: string } }>(
    '/api/places',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Finds cities and countries by their name in any language, each with what a night may cost there',
        description:
          'Without a text, the places that the policy of the company names, at most eight, the nearest first. Nothing ' +
          'is stored of what was looked for.',
        querystring: schema.placesQuery,
        response: { 200: schema.foundPlaces, 429: refusal('RATE_LIMITED') },
      },
    },
    async (request) => {
      const member = memberOf(request)
      await limitPerson(deps, SEARCHES, member.userId)
      const { q = '', language: asked } = request.query
      return withCompany(deps.db, member.companyId, async (tx) => {
        const language = await languageFor(tx, member, asked)
        const { currency } = await accountingOf(tx, deps, member.companyId)
        const stored = await storedPolicy(tx, member.companyId)
        const policy = countedPolicy(stored, await teamOf(tx, member))
        const home = stored.sheet.city && cityOf(stored.sheet.city)
        const places = q.trim() === '' ? ownPlaces(policy, home, language) : searchPlaces(q, language, policy)
        return {
          currency,
          places: places.map((place) => ({ ...place, night: nightAt(policy, place)?.amount ?? null })),
          elsewhere: nightAt(policy, { country: null, city: null, cityId: null })?.amount ?? null,
        }
      })
    },
  )

  app.get<{ Querystring: InLanguage & TripAsked }>(
    '/api/policy/trip',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Tells what one may spend on a trip, and when to book it, by the policy as it counts for the person',
        description:
          'For a city of `/api/places`, a whole country, or a town that the company wrote. Without a place, for every ' +
          'place that the policy does not name. What is off is null or not there. Nothing is stored of what was asked.',
        querystring: schema.tripQuery,
        response: { 200: schema.trip, 422: refusal('UNKNOWN_PLACE'), 429: refusal('RATE_LIMITED') },
      },
    },
    async (request) => {
      const member = memberOf(request)
      await limitPerson(deps, TRIPS, member.userId)
      const { language: asked, ...trip } = request.query
      return withCompany(deps.db, member.companyId, async (tx) =>
        tripFor(tx, deps, member, trip, await languageFor(tx, member, asked)),
      )
    },
  )
}
