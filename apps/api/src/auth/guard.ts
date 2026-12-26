import { can, type Role } from '@reimbear/core'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authUser, membership, sessionEmergencyUse } from '../db/auth-schema.ts'
import { companySettings } from '../db/schema.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany, withPerson } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { ApiError } from '../errors.ts'
import { raiseAlert } from '../security/alerts.ts'
import { type Access, changesState } from './access.ts'
import { clearSessionCookie, sessionCookieName } from './cookies.ts'
import { companiesThroughProvider } from './password-links.ts'
import { ATTEMPTS_OF_CLIENT, clientSubject } from './rate-limit.ts'
import type { SessionInfo } from './sessions.ts'

/** The person who makes the request, in the company that it is for. */
export type Member = { userId: string; companyId: string; memberId: string; roles: Role[]; sessionId: string }

/** Every code that the guard answers. */
export const GUARD_REFUSALS = [
  'NOT_FOUND',
  'CROSS_SITE_REQUEST',
  'RATE_LIMITED',
  'UNAUTHENTICATED',
  'SESSION_CHANGED',
  'PASSWORD_SESSION_REQUIRED',
  'SECOND_FACTOR_REQUIRED',
  'SECOND_FACTOR_SETUP_REQUIRED',
  'COMPANY_REQUIRED',
  'SSO_SESSION_OTHER_COMPANY',
  'SSO_REQUIRED',
  'EMERGENCY_SESSION_EXPIRED',
  'EMERGENCY_SESSION_OTHER_COMPANY',
  'FORBIDDEN',
] as const

function refuse(statusCode: number, code: (typeof GUARD_REFUSALS)[number], extra?: Record<string, unknown>): never {
  throw new ApiError(statusCode, code, extra)
}

/** Every address of the API starts with it. */
export const API_PREFIX = '/api/'

/**
 * Decides every request before its body is read, by the `config` of its route. The rules are applied in one order, and
 * the first that fails answers. `@fastify/cookie` is registered before it.
 */
export function registerGuard(app: FastifyInstance, deps: Deps): void {
  const { config, limiter, sessions } = deps
  const cookieName = sessionCookieName(config.publicUrl)
  /** What ends the attempts that count only if the request fails. */
  const unended = new WeakMap<FastifyRequest, (outcome: Outcome) => Promise<void>>()

  /** Counts the request against the limit of its route, whose name is its pattern: an address can be varied. */
  async function countAttempt(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const { config, url } = request.routeOptions
    if (!config.rateLimit) return
    const { max, windowSeconds, counts } = config.rateLimit
    const rule = { name: `${request.method} ${url}`, max, windowSeconds }
    const subject = clientSubject(request.ip)
    if (counts === 'all') {
      const counted = await limiter.hit(rule, subject)
      if (!counted.allowed) refuse(429, 'RATE_LIMITED', { retryAfter: counted.retryAfter })
      return
    }

    const everyRequest = { name: `${rule.name}:all`, max: ATTEMPTS_OF_CLIENT, windowSeconds }
    const counted = await limiter.hit(everyRequest, subject)
    if (!counted.allowed) refuse(429, 'RATE_LIMITED', { retryAfter: counted.retryAfter })
    const attempt = await limiter.attempt(rule, subject)
    if (!attempt.allowed) {
      await limiter.refund(everyRequest, subject, counted.window)
      refuse(429, 'RATE_LIMITED', { retryAfter: attempt.retryAfter })
    }
    unended.set(request, async (outcome) => {
      if (outcome === 'limited') await limiter.refund(everyRequest, subject, counted.window)
      await (outcome === 'failure' ? attempt.fail() : attempt.refund())
    })
    // Whoever leaves before the answer gets nothing back, and holds up nobody who waits.
    const leave = () => void endAttempt(request, 'failure')
    if (reply.raw.closed) leave()
    else reply.raw.once('close', leave)
  }

  /** Ends the attempt of a request, once. What cannot be written stays counted, and the answer goes out. */
  async function endAttempt(request: FastifyRequest, outcome: Outcome): Promise<void> {
    const end = unended.get(request)
    unended.delete(request)
    try {
      await end?.(outcome)
    } catch (error) {
      request.log.error({ code: errorCode(error) }, 'The outcome of an attempt could not be counted')
    }
  }

  app.addHook('onRequest', async (request, reply) => {
    // Some answers hold recovery codes. An address that is written in another way still matches the pattern.
    if ([request.routeOptions.url, request.url].some((url) => url?.startsWith(API_PREFIX))) {
      reply.header('cache-control', 'no-store')
    }
    if (request.is404) refuse(404, 'NOT_FOUND')
    const { access, crossSite, personLimit } = request.routeOptions.config
    if (access === undefined) throw new Error('The route does not declare its access')

    if (changesState(request.method) && !crossSite && !isFromOrigin(request, config.publicUrl.origin)) {
      refuse(403, 'CROSS_SITE_REQUEST')
    }
    await countAttempt(request, reply)
    if (access === 'public') return

    const token = request.cookies[cookieName]
    const session = token ? await sessions.find(token) : null
    if (!session) {
      clearSessionCookie(reply, config.publicUrl)
      refuse(401, 'UNAUTHENTICATED')
    }
    if (!isForPersonOf(session, request)) refuse(401, 'SESSION_CHANGED')
    checkSession(session, access)
    request.session = session
    if (access === 'session:any' || access === 'session:pending') return
    if (access === 'session' || access === 'session:password') return

    const member = await enterCompany(deps, session, requestedCompany(request))
    if (access !== 'member' && !can(member.roles, access)) refuse(403, 'FORBIDDEN')
    request.member = member
    if (personLimit && changesState(request.method)) {
      const { allowed, retryAfter } = await limiter.hit(personLimit, `${member.companyId}|${member.userId}`)
      if (!allowed) refuse(429, 'RATE_LIMITED', { retryAfter })
    }
  })

  // Before the answer is sent, so that whoever has it can count on it. An answer without an attempt is not held up.
  app.addHook('onSend', (request, { statusCode }, payload, done) => {
    if (!unended.has(request)) return done(null, payload)
    const isFailure = statusCode >= 400 || request.isMiss
    const outcome = statusCode === 429 ? 'limited' : isFailure ? 'failure' : 'success'
    void endAttempt(request, outcome).then(() => done(null, payload))
  })
}

/** How a request ended: `limited` is a refusal by another limit than that of the route. */
type Outcome = 'success' | 'failure' | 'limited'

/**
 * Tells whether a request comes from a page of the web app. Browsers send `Origin` with every change. Without it, only
 * `Sec-Fetch-Site`, which no page can write, is believed.
 */
function isFromOrigin(request: FastifyRequest, publicOrigin: string): boolean {
  const { origin } = request.headers
  return origin === undefined ? request.headers['sec-fetch-site'] === 'same-origin' : origin === publicOrigin
}

/**
 * Whether the request comes from a page of the person who has the session. All tabs of a browser share the session, so a
 * page can still be that of the person before. The web app says whose page it is; whatever does not say it is believed.
 */
function isForPersonOf({ userId }: SessionInfo, request: FastifyRequest): boolean {
  const named = request.headers['x-user-id']
  return named === undefined || String(named).toLowerCase() === userId
}

/** Refuses a session that is not of the kind that the route asks for. */
function checkSession({ method, hasSecondFactor }: SessionInfo, access: Exclude<Access, 'public'>): void {
  if (access === 'session:any') return
  if (access === 'session:pending') {
    // The steps of the second factor would turn a session of a provider into one that opens every company.
    if (method !== 'password') refuse(403, 'PASSWORD_SESSION_REQUIRED')
    return
  }
  if (method === 'password') refuse(403, hasSecondFactor ? 'SECOND_FACTOR_REQUIRED' : 'SECOND_FACTOR_SETUP_REQUIRED')
  if (access === 'session:password' && isFromProvider(method)) refuse(403, 'PASSWORD_SESSION_REQUIRED')
}

function isFromProvider(method: SessionInfo['method']): boolean {
  return method === 'saml' || method === 'oidc'
}

/** The company that a request is for, written as the database writes it. */
function requestedCompany(request: FastifyRequest): string {
  try {
    return canonicalUuid(String(request.headers['x-company-id']), 'The company id')
  } catch {
    return refuse(400, 'COMPANY_REQUIRED')
  }
}

/** Whether a session that was opened with a password may be used in a company. */
export function isPasswordAllowed(input: { ssoRequired: boolean; isEmergencyAdmin: boolean }): boolean {
  return !input.ssoRequired || input.isEmergencyAdmin
}

/** Finds what the person is in the company, and refuses a session that does not open it. */
async function enterCompany(deps: Deps, session: SessionInfo, companyId: string): Promise<Member> {
  const { id: sessionId, userId, method, ssoCompanyId } = session
  if (isFromProvider(method) && ssoCompanyId !== companyId) refuse(403, 'SSO_SESSION_OTHER_COMPANY')

  const [found] = await withPerson(deps.authDb, userId, (tx) =>
    tx
      .select({
        memberId: membership.id,
        roles: membership.roles,
        isEmergencyAdmin: membership.emergencyAccess,
        ssoRequired: companySettings.ssoRequired,
        emergencyCompanyId: sessionEmergencyUse.companyId,
        passwordAddedAt: authUser.passwordAddedAt,
        emailNormalized: authUser.emailNormalized,
        isEmergencyOver: sql<boolean>`${session.createdAt} < now() - interval '1 hour'`,
      })
      .from(membership)
      .innerJoin(authUser, eq(authUser.id, membership.userId))
      .innerJoin(companySettings, eq(companySettings.companyId, membership.companyId))
      .leftJoin(sessionEmergencyUse, eq(sessionEmergencyUse.sessionId, sessionId))
      .where(and(eq(membership.companyId, companyId), eq(membership.userId, userId), isNull(membership.removedAt))),
  )
  if (!found) refuse(404, 'NOT_FOUND')

  if (isFromProvider(method)) return { userId, companyId, memberId: found.memberId, roles: found.roles, sessionId }
  // A first password that came by a link to the mailbox is not a way round a provider.
  const isForProvider =
    found.passwordAddedAt !== null && (await companiesThroughProvider(deps, { ...found, id: userId })).has(companyId)
  const ssoRequired = found.ssoRequired || isForProvider
  if (ssoRequired) {
    if (!isPasswordAllowed({ ...found, ssoRequired })) refuse(403, 'SSO_REQUIRED')
    if (found.isEmergencyOver) refuse(403, 'EMERGENCY_SESSION_EXPIRED')
    const openedCompanyId = found.emergencyCompanyId ?? (await useEmergencyAccess(deps, session, companyId))
    if (openedCompanyId !== companyId) refuse(403, 'EMERGENCY_SESSION_OTHER_COMPANY')
  }
  return { userId, companyId, memberId: found.memberId, roles: found.roles, sessionId }
}

/**
 * Records that a session uses emergency access in a company, and tells its administrators. Returns the company that the
 * session is for, which is another one if a request at the same moment was first. That request is waited for: nothing is
 * opened before the event is stored.
 */
async function useEmergencyAccess(
  deps: Deps,
  { id: sessionId, userId }: SessionInfo,
  companyId: string,
): Promise<string | undefined> {
  const { companyId: openedCompanyId, isFirst } = await withCompany(deps.authDb, companyId, async (tx) => {
    const [inserted] = await tx
      .insert(sessionEmergencyUse)
      .values({ sessionId, companyId })
      .onConflictDoNothing()
      .returning({ companyId: sessionEmergencyUse.companyId })
    if (!inserted) {
      const [used] = await tx
        .select({ companyId: sessionEmergencyUse.companyId })
        .from(sessionEmergencyUse)
        .where(eq(sessionEmergencyUse.sessionId, sessionId))
      return { companyId: used?.companyId, isFirst: false }
    }
    await raiseAlert(tx, deps.outbox, { companyId, kind: 'emergency-access' })
    await deps.audit.recordEvent(tx, { companyId, actorId: userId, action: 'emergency-access.used' })
    return { companyId, isFirst: true }
  })
  if (isFirst) deps.outbox.dispatchSoon()
  return openedCompanyId
}
