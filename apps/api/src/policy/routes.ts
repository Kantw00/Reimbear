import { can, todayIn } from '@reimbear/core'
import type { Language } from '@reimbear/places'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { Member } from '../auth/guard.ts'
import { PLACE_LISTS, SETTINGS } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { category, team } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { answer, type IdParams, idParams, noContent, text } from '../settings/schemas.ts'
import { accountingOf } from '../settings/service.ts'
import { levelOf } from './changed.ts'
import { examplePolicy } from './example.ts'
import {
  addException,
  changeException,
  type ExceptionChange,
  type NewException,
  removeException,
} from './exceptions.ts'
import { cityNamed, named } from './find-places.ts'
import { readOfficialList, regionOf, takeOfficialList, undoOfficialList } from './official.ts'
import {
  addPlace,
  changePlace,
  type ListedPlace,
  type PastedLine,
  readLines,
  removePlace,
  removePlaces,
  type TakenPlace,
  takeList,
} from './places.ts'
import * as schema from './schemas.ts'
import { type SentSheet, saveSheet } from './sheet.ts'
import { type Sheet, type StoredException, type StoredPlace, storedPolicy, teamOf } from './stored.ts'
import { languageFor, tripRoutes } from './trip-routes.ts'
import { whomToAsk } from './whom-to-ask.ts'

const mayChange = ({ roles }: Member) => can(roles, 'settings.manage')
/** Whoever reviews expenses has to know what counts for each team. */
const readsTeams = (member: Member) => mayChange(member) || can(member.roles, 'report.review')
const changes = { access: 'settings.manage', personLimit: SETTINGS } as const
const forbidden = refusal('FORBIDDEN')
const made = { 200: answer({ id: text }), 201: answer({ id: text }) }

/** Adds the routes of the expense policy: what people read before they buy, and what administrators write. */
export async function policyRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  sheetRoutes(app, deps)
  placeRoutes(app, deps)
  listRoutes(app, deps)
  exceptionRoutes(app, deps)
  tripRoutes(app, deps)
}

function sheetRoutes(app: FastifyInstance, deps: Deps): void {
  app.get<{ Querystring: { language?: Language } }>(
    '/api/policy',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Reads the expense policy: the rules for everybody, and what the team of the person has instead',
        querystring: schema.policyQuery,
        response: { 200: schema.policyAnswer },
      },
    },
    async (request) => {
      const member = memberOf(request)
      return withCompany(deps.db, member.companyId, (tx) => policyAnswer(tx, deps, member, request.query.language))
    },
  )

  app.put<{ Body: SentSheet & { version: number } }>(
    '/api/policy',
    {
      config: changes,
      schema: {
        summary:
          'Saves the whole policy, but for the amounts of hotel nights and of teams, if it is still the one that was ' +
          'seen. What a team has in place of a limit goes with the limit. A country without any amount for a meal is ' +
          'left out',
        body: schema.newSheet,
        response: {
          200: schema.policyAnswer,
          403: forbidden,
          409: refusal('CHANGED_MEANWHILE'),
          422: schema.namedRefusal(
            ...['UNKNOWN_CATEGORY', 'UNKNOWN_COUNTRY', 'LIMIT_TWICE', 'RULE_INCOMPLETE'],
            ...['AMOUNT_INVALID', 'PLACE_INVALID', 'PLACE_TWICE'],
          ),
        },
      },
    },
    async (request) => {
      const member = memberOf(request)
      return saveSheet(deps, member, request.body, (tx) => policyAnswer(tx, deps, member))
    },
  )
}

function placeRoutes(app: FastifyInstance, deps: Deps): void {
  app.get<{ Querystring: { language?: Language } }>(
    '/api/policy/places',
    {
      config: { access: 'member' },
      schema: {
        summary:
          'Lists the amounts for a night in a hotel: everywhere else first, then by country. Whoever may not change ' +
          'them sees none while the rule is off',
        querystring: schema.policyQuery,
        response: { 200: schema.places },
      },
    },
    async (request) => {
      const member = memberOf(request)
      return withCompany(deps.db, member.companyId, async (tx) => {
        const { currency } = await accountingOf(tx, deps, member.companyId)
        const { sheet, places } = await storedPolicy(tx, member.companyId)
        const shown = mayChange(member) || sheet.hotels.level !== null ? places : []
        const language = await languageFor(tx, member, request.query.language)
        return {
          currency,
          places: shown.map((place) => {
            const region = regionOf(place.cityId)
            return { ...place, city: cityNamed(place, language), ...(region && { region }) }
          }),
        }
      })
    },
  )

  app.post<{ Body: StoredPlace }>(
    '/api/policy/places',
    {
      config: changes,
      schema: {
        summary: 'Adds an amount for a night: for a city, for a whole country, or without both for everywhere else',
        body: schema.newPlace,
        response: {
          ...made,
          403: forbidden,
          409: refusal('ID_ALREADY_USED', 'PLACE_EXISTS', 'LIMIT_REACHED'),
          422: schema.namedRefusal('UNKNOWN_COUNTRY'),
        },
      },
    },
    async (request, reply) => {
      const isNew = await addPlace(deps, memberOf(request), request.body)
      return reply.code(isNew ? 201 : 200).send({ id: request.body.id.toLowerCase() })
    },
  )

  app.put<{ Body: { mode: 'add' | 'replace'; places: ListedPlace[] } }>(
    '/api/policy/places',
    {
      config: changes,
      schema: {
        summary:
          'Takes a whole list of places with their amounts, if each is still as it was seen. Those that are not in ' +
          'it stay',
        body: schema.placeList,
        response: {
          200: schema.listOutcome,
          403: forbidden,
          409: schema.namedRefusal('CHANGED_MEANWHILE', 'LIMIT_REACHED'),
          422: schema.namedRefusal('UNKNOWN_COUNTRY', 'AMOUNT_INVALID', 'PLACE_INVALID', 'PLACE_TWICE'),
        },
      },
    },
    async (request) => takeList(deps, memberOf(request), request.body),
  )

  app.patch<IdParams & { Body: { amount: number; expectedAmount?: number } }>(
    '/api/policy/places/:id',
    {
      config: changes,
      schema: {
        summary: 'Changes the amount of a place, if it is still the expected one',
        params: idParams,
        body: schema.placeChange,
        response: {
          200: schema.placeAnswer,
          403: forbidden,
          404: refusal('NOT_FOUND'),
          409: refusal('CHANGED_MEANWHILE'),
        },
      },
    },
    async (request) => changePlace(deps, memberOf(request), { ...request.body, id: request.params.id }),
  )

  app.delete<IdParams & { Querystring: { expectedAmount?: number } }>(
    '/api/policy/places/:id',
    {
      config: changes,
      schema: {
        summary:
          'Removes a place, if its amount is still the expected one. That of its country or of everywhere counts then',
        params: idParams,
        querystring: schema.seenPlace,
        response: {
          204: noContent,
          403: forbidden,
          404: refusal('NOT_FOUND'),
          409: refusal('CHANGED_MEANWHILE'),
        },
      },
    },
    async (request, reply) => {
      await removePlace(deps, memberOf(request), { ...request.query, id: request.params.id })
      return reply.code(204).send()
    },
  )
}

/** What helps to write many amounts at once: an example, the official list, and a list from a spreadsheet. */
function listRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/policy/example',
    {
      config: { access: 'settings.manage' },
      schema: {
        summary: 'Gives a whole policy to start from, in the currency of the company. Nothing of it is stored',
        response: { 200: schema.example },
      },
    },
    async (request) => examplePolicy(deps, memberOf(request)),
  )

  app.post<{ Body: { language: Language; lines: PastedLine[] } }>(
    '/api/policy/places/read',
    {
      config: { access: 'settings.manage', personLimit: PLACE_LISTS },
      schema: {
        summary: 'Finds the places that the lines of a spreadsheet name, and changes nothing',
        body: schema.pastedLines,
        response: { 200: schema.readLines, 403: forbidden, 429: refusal('RATE_LIMITED') },
      },
    },
    async (request) => ({ lines: await readLines(deps, memberOf(request), request.body) }),
  )

  app.post<{ Body: { places: { id: string; expectedAmount: number }[] } }>(
    '/api/policy/places/remove',
    {
      config: changes,
      schema: {
        summary: 'Removes many places at once, if the amount of each is still the expected one',
        body: schema.placeRemoval,
        response: { 200: schema.removed, 403: forbidden, 409: refusal('CHANGED_MEANWHILE') },
      },
    },
    async (request) => removePlaces(deps, memberOf(request), request.body.places),
  )

  app.get<{ Querystring: { language: Language } }>(
    '/api/policy/official-nights',
    {
      config: { access: 'settings.manage' },
      schema: {
        summary:
          'Gives the amounts for hotel nights that the German Finance Ministry publishes for tax purposes, in the ' +
          'currency of the company and beside what it has',
        querystring: schema.inLanguage,
        response: { 200: schema.officialList, 404: refusal('RATE_UNKNOWN') },
      },
    },
    async (request) => readOfficialList(deps, memberOf(request), request.query.language),
  )

  app.post<{ Body: { mode: 'add' | 'replace'; language: Language; rate: string } }>(
    '/api/policy/official-nights',
    {
      config: changes,
      schema: {
        summary: 'Takes these amounts over, if the exchange rate is still the one that was seen',
        body: schema.officialTaking,
        response: {
          200: schema.officialOutcome,
          403: forbidden,
          404: refusal('RATE_UNKNOWN'),
          409: refusal('CHANGED_MEANWHILE', 'LIMIT_REACHED'),
        },
      },
    },
    async (request) => takeOfficialList(deps, memberOf(request), request.body),
  )

  app.post<{ Body: { places: TakenPlace[] } }>(
    '/api/policy/official-nights/undo',
    {
      config: changes,
      schema: {
        summary: 'Undoes that, but for the places that somebody changed or removed since',
        body: schema.takenPlaces,
        response: { 200: schema.undone, 403: forbidden },
      },
    },
    async (request) => undoOfficialList(deps, memberOf(request), request.body.places),
  )
}

function exceptionRoutes(app: FastifyInstance, deps: Deps): void {
  app.post<{ Body: NewException }>(
    '/api/policy/exceptions',
    {
      config: changes,
      schema: {
        summary: 'Gives a team an amount or a class of its own in place of a rule. The level stays as for everybody',
        body: schema.newException,
        response: {
          ...made,
          403: forbidden,
          409: refusal('ID_ALREADY_USED', 'EXCEPTION_EXISTS', 'LIMIT_REACHED'),
          422: schema.namedRefusal('UNKNOWN_TEAM', 'UNKNOWN_COUNTRY', 'UNKNOWN_CATEGORY', 'UNKNOWN_LIMIT'),
        },
      },
    },
    async (request, reply) => {
      const isNew = await addException(deps, memberOf(request), request.body)
      return reply.code(isNew ? 201 : 200).send({ id: request.body.id.toLowerCase() })
    },
  )

  type Seen = { expectedAmount?: number; expectedClass?: NonNullable<ExceptionChange['travelClass']> }
  app.patch<IdParams & { Body: ExceptionChange & Seen }>(
    '/api/policy/exceptions/:id',
    {
      config: changes,
      schema: {
        summary: 'Changes the amount or the class of a team, if it is still the expected one',
        params: idParams,
        body: schema.exceptionChange,
        response: {
          200: schema.exception,
          403: forbidden,
          404: refusal('NOT_FOUND'),
          409: refusal('CHANGED_MEANWHILE'),
        },
      },
    },
    async (request) => changeException(deps, memberOf(request), { ...request.body, id: request.params.id }),
  )

  app.delete<IdParams & { Querystring: Seen }>(
    '/api/policy/exceptions/:id',
    {
      config: changes,
      schema: {
        summary: 'Makes a rule for a team the same as for everybody again, if the exception is still the expected one',
        params: idParams,
        querystring: schema.seenException,
        response: {
          204: noContent,
          403: forbidden,
          404: refusal('NOT_FOUND'),
          409: refusal('CHANGED_MEANWHILE'),
        },
      },
    },
    async (request, reply) => {
      await removeException(deps, memberOf(request), { ...request.query, id: request.params.id })
      return reply.code(204).send()
    },
  )
}

/** The policy as a person may read it. A rule that is off is nobody's business but that of whoever writes it. */
async function policyAnswer(tx: Tx, deps: Deps, member: Member, language?: Language) {
  const { companyId } = member
  const { currency, timeZone, distanceUnit } = await accountingOf(tx, deps, companyId)
  const { row, version, sheet, places, exceptions } = await storedPolicy(tx, companyId)
  const isWriter = mayChange(member)
  const inLanguage = await languageFor(tx, member, language)
  const categories = await tx
    .select({ id: category.id, name: category.name, archived: sql<boolean>`${category.archivedAt} is not null` })
    .from(category)
    .where(eq(category.companyId, companyId))
    .orderBy(asc(category.position), asc(category.createdAt), asc(category.id))
  const isArchived = (id: string | null) => categories.some((each) => each.id === id && each.archived)
  const rules = isWriter ? sheet : withoutOff(sheet, isArchived)
  const isRead = (each: StoredException) => isWriter || (levelOf(sheet, each) !== null && !isArchived(each.categoryId))
  const ofTeam = ({ id, name }: { id: string; name: string }) => ({
    ...{ id, name },
    exceptions: exceptions
      .filter((each) => each.teamId === id && isRead(each))
      .map((each) => ({ ...each, city: cityNamed(each, inLanguage) })),
  })
  const own = await teamOf(tx, member)
  const elsewhere = places.find((place) => place.country === null)
  const hasNights = isWriter || sheet.hotels.level !== null
  return {
    isSet: row !== null,
    changedOn: row && todayIn(timeZone, row.changedAt),
    currency,
    rules,
    nights: {
      elsewhere: hasNights ? (elsewhere?.amount ?? null) : null,
      places: hasNights ? places.length - (elsewhere ? 1 : 0) : 0,
    },
    categories: categories.filter(({ id }) => rules.limits.some(({ categoryId }) => categoryId === id)),
    team: own && ofTeam(own),
    from: sheet.city && named(sheet.city, inLanguage).city,
    distanceUnit,
    ask: hasBlocking(rules) ? await whomToAsk(tx, member.userId) : null,
    ...(isWriter && { version }),
    ...(readsTeams(member) && { teams: (await teamsOf(tx, companyId)).map(ofTeam) }),
  }
}

/** Whether any rule keeps an expense back. The people to talk to are then named. */
const hasBlocking = ({ meals, guests, hotels, limits, receipt, delay, duplicate }: Sheet) =>
  [meals, guests, hotels, ...limits, receipt, delay, duplicate].some(({ level }) => level === 'block')

async function teamsOf(tx: Tx, companyId: string): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: team.id, name: team.name })
    .from(team)
    .where(and(eq(team.companyId, companyId), isNull(team.archivedAt)))
    .orderBy(asc(sql`lower(${team.name})`), asc(team.id))
}

function withoutOff(sheet: Sheet, isArchived: (id: string) => boolean): Sheet {
  const { meals, guests, hotelBooking, shortFlight, longFlight, train, receipt, delay } = sheet
  const noFlight = { level: null, days: null, travelClass: null }
  const noMeals = { country: null, breakfast: null, lunch: null, dinner: null, day: null }
  return {
    ...sheet,
    meals: meals.level === null ? { level: null, amounts: [noMeals] } : meals,
    guests: guests.level === null ? { level: null, amount: null } : guests,
    hotelBooking: hotelBooking.level === null ? { level: null, days: null } : hotelBooking,
    shortFlight: shortFlight.level === null ? noFlight : shortFlight,
    longFlight: longFlight.level === null ? noFlight : longFlight,
    train: train.level === null ? { level: null, travelClass: null } : train,
    limits: sheet.limits.filter(({ level, categoryId }) => level !== null && !isArchived(categoryId)),
    receipt: receipt.level === null ? { level: null, above: null } : receipt,
    delay: delay.level === null ? { level: null, days: null } : delay,
  }
}
