import { ANY_COUNTRY_CODES, DISTANCE_UNITS, type Role, TAX_MODES } from '@reimbear/core'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sessionCookieName, setSessionCookie } from '../auth/cookies.ts'
import type { Member } from '../auth/guard.ts'
import { SETTINGS } from '../auth/person-limits.ts'
import type { SessionInfo } from '../auth/sessions.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { uuid as id } from '../id-schema.ts'
import type { Locale } from '../jobs/email.ts'
import {
  acceptInvitation,
  cancelInvitation,
  changeCompany,
  changeMember,
  changeSettings,
  checkEvents,
  createCompany,
  currentCompany,
  inspectInvitation,
  invite,
  listCompanies,
  listEvents,
  listInvitations,
  listMembers,
  removeMember,
  resendInvitation,
  sendPasswordLink,
  setUp,
  setupState,
} from './service.ts'
import { START_REFUSALS } from './start.ts'

const text = { type: 'string' }
const nullableText = { type: ['string', 'null'] }
const flag = { type: 'boolean' }
const time = { type: 'string', format: 'date-time' }
const locale = { type: 'string', enum: ['en', 'fr', 'de', 'it'] satisfies Locale[] }
const country = { type: 'string', enum: ANY_COUNTRY_CODES }
const distanceUnit = { type: 'string', enum: DISTANCE_UNITS }
const taxMode = { type: 'string', enum: TAX_MODES }
const role = { type: 'string', enum: ['employee', 'manager', 'accountant', 'admin'] satisfies Role[] }
const roles = { type: 'array', items: role }
const chosenRoles = { ...roles, minItems: 1, uniqueItems: true }

/** What can be left out when a company is made. The first two are required where we have no rules for the country. */
const choices = {
  currency: { ...text, description: 'By ISO 4217. Without it, that of the country, if we have rules for it' },
  timeZone: {
    ...text,
    description: 'By its IANA name. Without it, that of the capital, if we have rules for the country',
  },
  distanceUnit,
  taxMode,
}
const CHOICES = Object.keys(choices)

/** The schema of an object. Without `optional`, every property is always there. */
function object(properties: Record<string, object>, optional: string[] = []): object {
  const required = Object.keys(properties).filter((name) => !optional.includes(name))
  return { type: 'object', additionalProperties: false, required, properties }
}

const listOf = (name: string, item: object) => object({ [name]: { type: 'array', items: item } })
const changed = { description: 'The change is made', ...object({}) }
const orphaned = {
  description: 'The person is removed. The teams and the people who had them as their manager have no approver now',
  ...object({ teams: { type: 'integer' }, people: { type: 'integer' } }),
}
const noContent = { description: 'Done', type: 'null' }
const invalid = refusal('INVALID_REQUEST')
const notFound = refusal('NOT_FOUND')
const limited = refusal('RATE_LIMITED')

const params = object({ id })
type ById = { id: string }

function memberOf(request: FastifyRequest): Member {
  if (!request.member) throw new Error('The access of this route is not that of a member')
  return request.member
}

function sessionOf(request: FastifyRequest): SessionInfo {
  if (!request.session) throw new Error('The access of this route is public')
  return request.session
}

/** Adds the routes of a company, its members and its invitations. */
export async function companyRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  addSetup(app, deps)
  addCompanies(app, deps)
  addMembers(app, deps)
  addInvitations(app, deps)
  addActivityLog(app, deps)
}

function addSetup(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/setup',
    {
      config: { access: 'public' },
      schema: {
        summary: 'Tells whether the first company is still to be made, and whether anyone may sign up',
        response: { 200: object({ setupNeeded: flag, signups: { type: 'string', enum: ['closed', 'open'] } }) },
      },
    },
    () => setupState(deps),
  )

  app.post<{ Body: Parameters<typeof setUp>[1] }>(
    '/api/setup',
    {
      config: { access: 'public', rateLimit: { max: 5, windowSeconds: 60, counts: 'failures' } },
      schema: {
        summary: 'Makes the first company and its administrator, with the setup token of the server',
        body: object(
          { token: text, companyName: text, country, ...choices, locale, name: text, email: text, password: text },
          CHOICES,
        ),
        response: {
          201: object({ companyId: id, next: { type: 'string', enum: ['second-factor-setup'] } }),
          400: invalid,
          403: refusal('SETUP_TOKEN_INVALID'),
          409: refusal('ALREADY_SET_UP', 'ACCOUNT_EXISTS'),
          422: refusal('WEAK_PASSWORD', ...START_REFUSALS),
          429: limited,
        },
      },
    },
    async (request, reply) => {
      const { companyId, session } = await setUp(deps, request.body)
      setSessionCookie(reply, deps.config.publicUrl, session)
      return reply.code(201).send({ companyId, next: 'second-factor-setup' })
    },
  )
}

function addCompanies(app: FastifyInstance, deps: Deps): void {
  const summary = { id, name: text, roles, ssoRequired: flag }

  app.get(
    '/api/companies',
    {
      config: { access: 'session' },
      schema: {
        summary: 'Lists the companies that the session opens',
        response: { 200: listOf('companies', object(summary)) },
      },
    },
    async (request) => ({ companies: await listCompanies(deps, sessionOf(request)) }),
  )

  if (deps.config.signups === 'open') {
    app.post<{ Body: Parameters<typeof createCompany>[2] }>(
      '/api/companies',
      {
        config: { access: 'session:password' },
        schema: {
          summary: 'Makes a company, administered by the person who asks',
          body: object({ name: text, country, ...choices, locale }, CHOICES),
          response: { 201: object({ id }), 400: invalid, 422: refusal(...START_REFUSALS), 429: limited },
        },
      },
      async (request, reply) => {
        const created = await createCompany(deps, sessionOf(request).userId, request.body)
        return reply.code(201).send(created)
      },
    )
  }

  app.get(
    '/api/companies/current',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Shows the company, and what the person is in it',
        response: {
          200: object({
            ...summary,
            country,
            currency: text,
            timeZone: text,
            distanceUnit,
            taxMode,
            locale,
            memberId: id,
          }),
        },
      },
    },
    (request) => currentCompany(deps, memberOf(request)),
  )

  app.patch<{ Body: { name?: string; ssoRequired?: boolean } }>(
    '/api/companies/current',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Renames the company, or changes whether it requires single sign-on',
        body: object({ name: text, ssoRequired: flag }, ['name', 'ssoRequired']),
        response: { 200: changed, 400: invalid, 409: refusal('SSO_NOT_TESTED', 'EMERGENCY_ADMIN_REQUIRED') },
      },
    },
    async (request) => {
      await changeCompany(deps, memberOf(request), request.body)
      return {}
    },
  )

  app.patch<{ Body: Parameters<typeof changeSettings>[2] }>(
    '/api/companies/current/settings',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Changes the language of the company, its time zone, or the unit of its distances',
        body: {
          ...object({ locale, timeZone: text, distanceUnit }, ['locale', 'timeZone', 'distanceUnit']),
          minProperties: 1,
        },
        response: { 200: changed, 422: refusal('UNKNOWN_TIME_ZONE') },
      },
    },
    async (request) => {
      await changeSettings(deps, memberOf(request), request.body)
      return {}
    },
  )
}

function addMembers(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/members',
    {
      config: { access: 'member.manage' },
      schema: {
        summary: 'Lists the members of the company',
        response: {
          200: listOf(
            'members',
            object({
              id,
              userId: id,
              name: text,
              email: text,
              roles,
              emergencyAccess: flag,
              origin: { type: 'string', enum: ['founder', 'invitation', 'sso'] },
              hasSecondFactor: flag,
              hasPassword: flag,
              joinedAt: time,
            }),
          ),
        },
      },
    },
    async (request) => ({ members: await listMembers(deps, memberOf(request).companyId) }),
  )

  const lastOne = refusal('LAST_ADMIN', 'EMERGENCY_ADMIN_REQUIRED')

  app.patch<{ Params: ById; Body: { roles?: Role[]; expectedRoles?: Role[]; emergencyAccess?: boolean } }>(
    '/api/members/:id',
    {
      config: { access: 'member.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Changes the roles or the emergency access of a member, if the roles are still the expected ones',
        params,
        body: object({ roles: chosenRoles, expectedRoles: chosenRoles, emergencyAccess: flag }, [
          'roles',
          'expectedRoles',
          'emergencyAccess',
        ]),
        response: {
          200: changed,
          404: notFound,
          409: refusal('LAST_ADMIN', 'EMERGENCY_ADMIN_REQUIRED', 'CHANGED_MEANWHILE'),
          422: refusal('EMERGENCY_NEEDS_PASSWORD'),
        },
      },
    },
    async (request) => {
      await changeMember(deps, memberOf(request), request.params.id, request.body)
      return {}
    },
  )

  app.delete<{ Params: ById }>(
    '/api/members/:id',
    {
      config: { access: 'member.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Removes a member from the company',
        params,
        response: { 200: orphaned, 404: notFound, 409: lastOne },
      },
    },
    async (request) => removeMember(deps, memberOf(request), request.params.id),
  )
}

function addInvitations(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/invitations',
    {
      config: { access: 'member.manage' },
      schema: {
        summary: 'Lists the invitations that can still be accepted',
        response: {
          200: listOf(
            'invitations',
            object({ id, email: text, roles, teamId: nullableText, expiresAt: time, invitedBy: nullableText }),
          ),
        },
      },
    },
    async (request) => ({ invitations: await listInvitations(deps, memberOf(request).companyId) }),
  )

  app.post<{ Body: { email: string; roles: Role[]; teamId?: string | null } }>(
    '/api/invitations',
    {
      config: { access: 'member.manage' },
      schema: {
        summary: 'Invites an address into the company, and into a team if one is named',
        body: object({ email: text, roles: chosenRoles, teamId: { ...id, type: ['string', 'null'] } }, ['teamId']),
        response: {
          201: object({ id }),
          400: invalid,
          409: refusal('ALREADY_A_MEMBER', 'TOO_MANY_INVITATIONS'),
          422: refusal('UNKNOWN_TEAM'),
          429: limited,
        },
      },
    },
    async (request, reply) => reply.code(201).send(await invite(deps, memberOf(request), request.body, request.log)),
  )

  app.post<{ Params: ById }>(
    '/api/invitations/:id/resend',
    {
      config: { access: 'member.manage' },
      schema: {
        summary: 'Sends an invitation again, with a new link',
        params,
        response: { 204: noContent, 404: notFound, 429: limited },
      },
    },
    async (request, reply) => {
      await resendInvitation(deps, memberOf(request), request.params.id, request.log)
      return reply.code(204).send()
    },
  )

  app.delete<{ Params: ById }>(
    '/api/invitations/:id',
    {
      config: { access: 'member.manage' },
      schema: { summary: 'Cancels an invitation', params, response: { 204: noContent, 404: notFound } },
    },
    async (request, reply) => {
      await cancelInvitation(deps, memberOf(request), request.params.id)
      return reply.code(204).send()
    },
  )

  const forInvited = { access: 'public', rateLimit: { max: 10, windowSeconds: 60, counts: 'failures' } } as const
  const gone = refusal('INVITATION_GONE')

  app.post<{ Body: { companyId: string; token: string } }>(
    '/api/invitations/inspect',
    {
      config: forInvited,
      schema: {
        summary: 'Shows an invitation to the person who has its link',
        body: object({ companyId: id, token: text }),
        response: {
          200: object({
            companyName: text,
            email: text,
            accountExists: flag,
            // Whether that account must first get a password, by `/api/invitations/password-link`.
            needsPassword: flag,
            // Names, for the team that the person will enter and for who approves there.
            team: nullableText,
            approver: nullableText,
          }),
          410: gone,
          429: limited,
        },
      },
    },
    (request) => inspectInvitation(deps, request.body),
  )

  app.post<{ Body: { companyId: string; token: string } }>(
    '/api/invitations/password-link',
    {
      config: forInvited,
      schema: {
        summary: 'Sends a link to choose a first password to the invited person, whose account has none',
        body: object({ companyId: id, token: text }),
        response: {
          200: object({ ok: { type: 'boolean', const: true } }),
          409: refusal('PASSWORD_NOT_NEEDED'),
          410: gone,
          429: limited,
        },
      },
    },
    async (request) => {
      await sendPasswordLink(deps, request.body)
      return { ok: true }
    },
  )

  app.post<{ Body: Parameters<typeof acceptInvitation>[2] }>(
    '/api/invitations/accept',
    {
      config: forInvited,
      schema: {
        summary: 'Accepts an invitation, with a new account or as the person who is signed in',
        body: object({ companyId: id, token: text, email: text, name: text, password: text, locale }, [
          'name',
          'password',
          'locale',
        ]),
        response: {
          200: object({ next: { type: ['string', 'null'], enum: ['second-factor-setup', null] } }),
          400: invalid,
          401: refusal('SIGN_IN_REQUIRED'),
          403: refusal('INVITATION_FOR_ANOTHER_ADDRESS', 'SSO_SESSION_OTHER_COMPANY'),
          410: gone,
          422: refusal('NAME_AND_PASSWORD_REQUIRED', 'WEAK_PASSWORD'),
          429: limited,
        },
      },
    },
    async (request, reply) => {
      const { publicUrl } = deps.config
      // The route is public, so the guard has not looked for a session.
      const token = request.cookies[sessionCookieName(publicUrl)]
      const session = token ? await deps.sessions.find(token) : null
      const opened = await acceptInvitation(deps, session, request.body)
      if (opened) setSessionCookie(reply, publicUrl, opened)
      return { next: opened ? 'second-factor-setup' : null }
    },
  )
}

function addActivityLog(app: FastifyInstance, deps: Deps): void {
  const seq = { type: 'integer', minimum: 1 }

  app.get<{ Querystring: { before?: number; limit: number } }>(
    '/api/audit-events',
    {
      config: { access: 'audit.read' },
      schema: {
        summary: 'Reads the activity log, from the newest event to the oldest',
        querystring: object({ before: seq, limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }, [
          'before',
          'limit',
        ]),
        response: {
          200: listOf(
            'events',
            object({
              seq,
              occurredAt: time,
              actorId: nullableText,
              actorName: nullableText,
              actorEmail: nullableText,
              action: text,
              targetId: nullableText,
              targetName: nullableText,
              targetEmail: nullableText,
              data: { type: 'object', additionalProperties: true },
            }),
          ),
        },
      },
    },
    async (request) => ({ events: await listEvents(deps, memberOf(request).companyId, request.query) }),
  )

  app.get(
    '/api/audit-events/check',
    {
      config: { access: 'audit.read' },
      schema: {
        summary: 'Checks that no event of the activity log was changed or taken out',
        response: { 200: object({ ok: flag, brokenAt: seq }, ['brokenAt']) },
      },
    },
    (request) => checkEvents(deps, memberOf(request).companyId),
  )
}
