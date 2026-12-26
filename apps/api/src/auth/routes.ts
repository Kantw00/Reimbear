import { and, desc, eq, gt, gte, isNotNull, isNull, lt, type SQL, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { deriveKey } from '../crypto/secrets.ts'
import { authCompany, authUser, emailToken, recoveryCode, session, totp } from '../db/auth-schema.ts'
import type { Db, Tx } from '../db/client.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid as id, nullableUuid } from '../id-schema.ts'
import type { EmailTemplate, Locale } from '../jobs/email.ts'
import type { AccountAction } from '../jobs/outbox.ts'
import { findAccount } from './accounts.ts'
import { clearSessionCookie, setSessionCookie } from './cookies.ts'
import { type EmailAddress, parseEmail } from './email-address.ts'
import { parseName } from './names.ts'
import { startPasswordAttempt, tooManyAttempts } from './password-attempts.ts'
import { askForPasswordLink, companiesToSignInThrough } from './password-links.ts'
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from './passwords.ts'
import { ATTEMPTS_OF_CLIENT, clientSubject, type Started } from './rate-limit.ts'
import { hashRecoveryCode, newRecoveryCodes } from './recovery-codes.ts'
import type { NewSession, SessionInfo, SessionMethod } from './sessions.ts'
import { hashToken, newToken } from './tokens.ts'
import { base32Encode, newTotpSecret, openTotpSecret, sealTotpSecret, totpUri, verifyTotp } from './totp.ts'

// Lock order. A transaction that changes a person takes the row of the person first, then their sessions, their second
// factor and their tokens. Two requests of one person that took them in different orders could block each other.

const MINUTE = 60
const HOUR = 60 * MINUTE

const CODES_OF_ACCOUNT = { name: 'second-factor:account', max: 10, windowSeconds: 15 * MINUTE }
const SIGN_UP_EMAILS = { name: 'sign-up:account', max: 3, windowSeconds: HOUR }

/** Lets the first of several requests report that wrong codes ended a session. A pending session lives 10 minutes. */
const REPORTS_OF_SESSION = { name: 'second-factor:report', max: 1, windowSeconds: 15 * MINUTE }

/** The number of failures at which `Sessions.recordFailure` ends a session. */
const FAILURES_OF_ENDED_SESSION = 5

const LINKS = {
  'verify-email': { path: '/email/verify', hours: 24 },
  'reset-password': { path: '/password/reset', hours: 1 },
} as const

type LinkPurpose = keyof typeof LINKS

type Person = {
  id: string
  email: string
  emailNormalized: string
  name: string
  locale: Locale
  passwordHash: string | null
  verified: boolean
}

type PasswordAttempt = { address: string; person: Person | null; password: string }

type NextStep = 'second-factor' | 'second-factor-setup'

const nextStep = (hasSecondFactor: boolean): NextStep => (hasSecondFactor ? 'second-factor' : 'second-factor-setup')

// ---------------------------------------------------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------------------------------------------------

/** A body or an answer whose properties are all required. */
const object = (properties: Record<string, object>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})

const text = { type: 'string' }
const time = { type: 'string', format: 'date-time' }
const locale = { type: 'string', enum: authUser.locale.enumValues }
const method = { type: 'string', enum: session.method.enumValues }

/** Longer than any password that `passwordProblem` accepts, so that it says why a long one is refused. */
const password = { type: 'string', maxLength: 1024 }
const email = { type: 'string', maxLength: 320 }
const code = { type: 'string', maxLength: 64 }
const token = { type: 'string', maxLength: 64 }

const codeBody = object({ code })
const passwordBody = object({ password })
const linkBody = object({ token, password })

const user = object({ id, name: text, email: text, locale })
const steps: NextStep[] = ['second-factor', 'second-factor-setup']
const complete = object({ next: { type: 'null' } })
const recoveryCodes = object({ recoveryCodes: { type: 'array', items: text } })
const done = object({ ok: { type: 'boolean', const: true } })
const nothing = { type: 'null', description: 'Done' }

const rateLimited = object({ code: { type: 'string', enum: ['RATE_LIMITED'] }, retryAfter: { type: 'integer' } })
const weakPassword = object({
  code: { type: 'string', enum: ['WEAK_PASSWORD'] },
  reason: { type: 'string', enum: ['too-short', 'too-long', 'is-email'] },
})

const failures = (max: number) => ({ max, windowSeconds: MINUTE, counts: 'failures' }) as const
const all = (max: number, windowSeconds = MINUTE) => ({ max, windowSeconds, counts: 'all' }) as const

// ---------------------------------------------------------------------------------------------------------------------
// What the routes share
// ---------------------------------------------------------------------------------------------------------------------

function refuse(statusCode: number, code: string, extra?: Record<string, unknown>): never {
  throw new ApiError(statusCode, code, extra)
}

/** The session that the guard found. */
function sessionOf(request: FastifyRequest): SessionInfo {
  if (!request.session) throw new Error('The route is public and has no session')
  return request.session
}

const shown = ({ id, name, email, locale }: Person) => ({ id, name, email, locale })

function refuseWeakPassword(password: string, email: string): void {
  const reason = passwordProblem(password, email)
  if (reason) refuse(422, 'WEAK_PASSWORD', { reason })
}

const isLiveSession = and(
  isNull(session.revokedAt),
  gt(session.idleExpiresAt, sql`now()`),
  gt(session.absoluteExpiresAt, sql`now()`),
)

/** The sessions that this one may see and end: a provider answers for the sessions of its company only. */
function sessionsInReach({ userId, ssoCompanyId }: SessionInfo): SQL | undefined {
  const ofCompany = ssoCompanyId === null ? undefined : eq(session.ssoCompanyId, ssoCompanyId)
  return and(eq(session.userId, userId), isLiveSession, ofCompany)
}

const isOpenLink = (token: string, purpose: LinkPurpose) =>
  and(
    eq(emailToken.tokenHash, hashToken(token)),
    eq(emailToken.purpose, purpose),
    isNull(emailToken.usedAt),
    gt(emailToken.expiresAt, sql`now()`),
  )

/** Runs what decides an attempt. When it throws, the attempt counts as failed, and holds up nobody behind it. */
async function endingOnError<T>(attempt: Pick<Started, 'fail'>, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    await attempt.fail()
    throw error
  }
}

type Helpers = ReturnType<typeof createHelpers>

function createHelpers({ authDb, config, limiter, outbox, sessions }: Deps) {
  const recoveryKey = deriveKey(config.secretKey, 'recovery-code')

  const personColumns = {
    id: authUser.id,
    email: authUser.email,
    emailNormalized: authUser.emailNormalized,
    name: authUser.name,
    locale: authUser.locale,
    passwordHash: authUser.passwordHash,
    verified: sql<boolean>`${isNotNull(authUser.emailVerifiedAt)}`,
  }

  async function personOf(address: EmailAddress): Promise<Person | null> {
    const [person] = await authDb
      .select(personColumns)
      .from(authUser)
      .where(eq(authUser.emailNormalized, address.normalized))
    return person ?? null
  }

  async function personOfId(userId: string): Promise<Person | null> {
    const [person] = await authDb.select(personColumns).from(authUser).where(eq(authUser.id, userId))
    return person ?? null
  }

  async function personOfSession({ userId }: SessionInfo): Promise<Person> {
    // Without a person, the account was deleted since the guard found its session.
    return (await personOfId(userId)) ?? refuse(401, 'UNAUTHENTICATED')
  }

  /** The person that a link was sent to, if it still works. */
  async function personOfLink(token: string, purpose: LinkPurpose): Promise<Person> {
    const [person] = await authDb
      .select(personColumns)
      .from(emailToken)
      .innerJoin(authUser, eq(authUser.id, emailToken.userId))
      .where(isOpenLink(token, purpose))
    return person ?? refuse(400, 'INVALID_TOKEN')
  }

  /** Uses up a link, which works once. */
  async function useLink(tx: Tx, token: string, purpose: LinkPurpose): Promise<void> {
    const used = await tx
      .update(emailToken)
      .set({ usedAt: sql`now()` })
      .where(isOpenLink(token, purpose))
      .returning({ userId: emailToken.userId })
    if (used.length === 0) refuse(400, 'INVALID_TOKEN')
  }

  async function useEveryLink(tx: Tx, userId: string): Promise<void> {
    await tx
      .update(emailToken)
      .set({ usedAt: sql`now()` })
      .where(and(eq(emailToken.userId, userId), isNull(emailToken.usedAt)))
  }

  /** Sends a link that proves that the person reads the mailbox. The token is in no request that a server logs. */
  async function queueLink(
    tx: Tx,
    person: Pick<Person, 'id' | 'email' | 'locale'>,
    purpose: LinkPurpose,
  ): Promise<void> {
    const { path, hours } = LINKS[purpose]
    const { token, hash } = newToken()
    const expiresAt = sql`now() + make_interval(hours => ${hours})`
    await tx.insert(emailToken).values({ tokenHash: hash, userId: person.id, purpose, expiresAt })
    const link = `${config.publicUrl.origin}${path}#token=${token}`
    await outbox.queueEmail(tx, { to: person.email, locale: person.locale, template: purpose, data: { link } })
  }

  async function reportFailures(userId: string): Promise<void> {
    const work = { kind: 'account-event', userId, action: 'sign-in.repeated-failures' } as const
    await authDb.transaction((tx) => outbox.queueWork(tx, work))
    outbox.dispatchSoon()
  }

  /**
   * One attempt at a password. `owner` is the person if the password is theirs. Without a person, or for one without a
   * password, it is null after the same work. `address` is what the attempts are counted for, whether anyone has it or
   * not. The caller ends the attempt with `accept` or `reject`.
   */
  async function tryPassword(request: FastifyRequest, { address, person, password }: PasswordAttempt) {
    const attempt = await startPasswordAttempt(limiter, { client: clientSubject(request.ip), address })
    const passwordHash = person?.passwordHash ?? null
    const isRight = await endingOnError(attempt, () => verifyPassword(passwordHash, password))
    return {
      owner: person && passwordHash !== null && isRight ? { ...person, passwordHash } : null,
      accept: attempt.refund,
      reject: async (): Promise<void> => {
        if ((await attempt.fail()) && person) await reportFailures(person.id)
      },
    }
  }

  /** Returns the person if the password is theirs, or null, whether their address is verified or not. */
  async function checkPassword(request: FastifyRequest, input: PasswordAttempt) {
    const { owner, accept, reject } = await tryPassword(request, input)
    await (owner ? accept() : reject())
    return owner
  }

  /** Asks for the password again: a stolen session must not become a stolen account. */
  async function confirmPassword(request: FastifyRequest, password: string) {
    const current = sessionOf(request)
    const person = await personOfSession(current)
    const confirmed = await checkPassword(request, { address: person.emailNormalized, person, password })
    if (confirmed) return confirmed
    await sessions.recordFailure(current.id)
    return refuse(401, 'INVALID_CREDENTIALS')
  }

  /**
   * One attempt at the second factor. `open` checks the code and returns what it gives, or null when it is wrong. Whoever
   * gets here knows the password, so a session that ends by wrong codes is reported.
   */
  async function trySecondFactor<T>(current: SessionInfo, open: () => Promise<T | null>): Promise<T> {
    const attempt = await limiter.attempt(CODES_OF_ACCOUNT, current.userId)
    if (!attempt.allowed) throw tooManyAttempts(attempt)
    const opened = await endingOnError(attempt, open)
    if (opened !== null) {
      await attempt.refund()
      return opened
    }
    const { ended } = await sessions.recordFailure(current.id)
    const isLastOfAccount = await attempt.fail()
    const isLastOfSession = ended && (await isFirstReportOf(current.id))
    if (isLastOfAccount || isLastOfSession) await reportFailures(current.userId)
    return refuse(401, 'INVALID_CODE')
  }

  /** Whether wrong codes ended the session, and not a right one or a sign-out, and no other request reported it. */
  async function isFirstReportOf(sessionId: string): Promise<boolean> {
    const [failed] = await authDb
      .select({ id: session.id })
      .from(session)
      .where(and(eq(session.id, sessionId), gte(session.failures, FAILURES_OF_ENDED_SESSION)))
    return failed !== undefined && (await limiter.hit(REPORTS_OF_SESSION, sessionId)).allowed
  }

  /** Keeps a session from being ended by another request until the transaction ends, or refuses one that is over. */
  async function holdSession(tx: Tx, { id, userId }: SessionInfo): Promise<void> {
    await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, userId)).for('key share')
    const [live] = await tx
      .select({ id: session.id })
      .from(session)
      .where(and(eq(session.id, id), isLiveSession))
      .for('update')
    if (!live) refuse(401, 'UNAUTHENTICATED')
  }

  const replaceSession = (tx: Tx, { id, userId }: SessionInfo, method: SessionMethod): Promise<NewSession> =>
    sessions.replace(tx, id, { userId, method })

  /** Gives the person ten new recovery codes in place of those they had. The transaction holds the person. */
  async function renewRecoveryCodes(tx: Tx, userId: string): Promise<string[]> {
    const codes = newRecoveryCodes()
    await tx.delete(recoveryCode).where(eq(recoveryCode.userId, userId))
    await tx
      .insert(recoveryCode)
      .values(codes.map((code) => ({ userId, codeHash: hashRecoveryCode(recoveryKey, code) })))
    return codes
  }

  /** Records what happened to an account, and tells the person. */
  async function tell(tx: Tx, person: Person, action: AccountAction, template: EmailTemplate): Promise<void> {
    await outbox.queueWork(tx, { kind: 'account-event', userId: person.id, action })
    await outbox.queueEmail(tx, { to: person.email, locale: person.locale, template, data: {} })
  }

  return {
    recoveryKey,
    personOf,
    personOfId,
    personOfSession,
    personOfLink,
    useLink,
    useEveryLink,
    queueLink,
    tryPassword,
    checkPassword,
    confirmPassword,
    trySecondFactor,
    holdSession,
    replaceSession,
    renewRecoveryCodes,
    tell,
  }
}

async function hasSecondFactor(on: Db | Tx, userId: string): Promise<boolean> {
  const [confirmed] = await on
    .select({ userId: totp.userId })
    .from(totp)
    .where(and(eq(totp.userId, userId), isNotNull(totp.confirmedAt)))
  return confirmed !== undefined
}

/** Adds the routes to sign in and out, and those of the account of a person. */
export async function sessionRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const helpers = createHelpers(deps)
  signInRoutes(app, deps, helpers)
  secondFactorRoutes(app, deps, helpers)
  accountRoutes(app, deps, helpers)
  resetRoutes(app, deps, helpers)
  if (deps.config.signups === 'open') signUpRoutes(app, deps, helpers)
}

// ---------------------------------------------------------------------------------------------------------------------
// The password step, and the end of a session
// ---------------------------------------------------------------------------------------------------------------------

function signInRoutes(app: FastifyInstance, { authDb, config, outbox, sessions }: Deps, helpers: Helpers): void {
  const { personOf, personOfSession, tryPassword } = helpers

  /**
   * Opens a session for a password that was just checked, or returns null when it was changed since. The rehash comes
   * before the read, and the read waits for whoever is ending the sessions of the person: see `Sessions.create`.
   */
  async function openSession(userId: string, checkedHash: string, rehashed: string | null) {
    return authDb.transaction(async (tx) => {
      if (rehashed !== null) {
        await tx
          .update(authUser)
          .set({ passwordHash: rehashed })
          .where(and(eq(authUser.id, userId), eq(authUser.passwordHash, checkedHash)))
      }
      const [now] = await tx
        .select({ passwordHash: authUser.passwordHash })
        .from(authUser)
        .where(eq(authUser.id, userId))
        .for('key share')
      if (now?.passwordHash !== (rehashed ?? checkedHash)) return null
      const opened = await sessions.create(tx, { userId, method: 'password' })
      return { opened, next: nextStep(await hasSecondFactor(tx, userId)) }
    })
  }

  app.post<{ Body: { email: string; password: string } }>(
    '/api/session/password',
    {
      config: { access: 'public', rateLimit: failures(5) },
      schema: {
        summary: 'Signs in with a password, which opens a session that owes the second factor',
        body: object({ email, password }),
        response: {
          200: object({ next: { type: 'string', enum: steps } }),
          401: refusal('INVALID_CREDENTIALS'),
          429: rateLimited,
        },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body
      const parsed = parseEmail(email)
      const found = parsed && (await personOf(parsed))
      const attempt = await tryPassword(request, { address: parsed?.normalized ?? email, person: found, password })
      const person = attempt.owner
      if (!person?.verified) {
        await attempt.reject()
        // Anyone can sign up with an address and a password, then try them here. An answer of its own for an address
        // that is not verified would tell that nobody had it before. So the answer and the work are those of a wrong
        // password, and only the mailbox tells more: see the handler of `refused-sign-in`.
        if (config.signups === 'open') {
          const work = { kind: 'refused-sign-in', unverifiedUserId: person?.id ?? null } as const
          await authDb.transaction((tx) => outbox.queueWork(tx, work))
          outbox.dispatchSoon()
        }
        return refuse(401, 'INVALID_CREDENTIALS')
      }
      await attempt.accept()
      const rehashed = needsRehash(person.passwordHash) ? await hashPassword(password) : null
      const result = await openSession(person.id, person.passwordHash, rehashed)
      if (!result) return refuse(401, 'INVALID_CREDENTIALS')
      setSessionCookie(reply, config.publicUrl, result.opened)
      return { next: result.next }
    },
  )

  app.get(
    '/api/session',
    {
      config: { access: 'session:any' },
      schema: {
        summary: 'Tells who is signed in, and what the session still owes',
        response: {
          200: object({
            user,
            method,
            next: { type: ['string', 'null'], enum: [...steps, null] },
            ssoCompanyId: nullableUuid,
          }),
          401: refusal('UNAUTHENTICATED'),
        },
      },
    },
    async (request) => {
      const current = sessionOf(request)
      const { method, ssoCompanyId } = current
      const next = method === 'password' ? nextStep(current.hasSecondFactor) : null
      return { user: shown(await personOfSession(current)), method, next, ssoCompanyId }
    },
  )

  app.post(
    '/api/session/sign-out',
    {
      config: { access: 'session:any' },
      schema: { summary: 'Ends this session', response: { 204: nothing, 401: refusal('UNAUTHENTICATED') } },
    },
    async (request, reply) => {
      await sessions.revoke(authDb, sessionOf(request).id)
      clearSessionCookie(reply, config.publicUrl)
      return reply.code(204).send()
    },
  )

  app.post(
    '/api/session/sign-out-everywhere',
    {
      config: { access: 'session' },
      schema: {
        summary: 'Ends every session of the person or, from single sign-on, those of the same company',
        response: { 204: nothing, 401: refusal('UNAUTHENTICATED') },
      },
    },
    async (request, reply) => {
      const { userId, ssoCompanyId } = sessionOf(request)
      await sessions.revokeAllOf(authDb, userId, ssoCompanyId === null ? {} : { ssoCompanyId })
      clearSessionCookie(reply, config.publicUrl)
      return reply.code(204).send()
    },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The second factor
// ---------------------------------------------------------------------------------------------------------------------

function secondFactorRoutes(app: FastifyInstance, deps: Deps, helpers: Helpers): void {
  const { authDb, config, outbox, sessions } = deps
  const { holdSession, personOfSession, renewRecoveryCodes, replaceSession, tell, trySecondFactor } = helpers

  async function factorOf(userId: string) {
    const [factor] = await authDb
      .select({ secret: totp.secretEncrypted, confirmedAt: totp.confirmedAt, lastStep: totp.lastStep })
      .from(totp)
      .where(eq(totp.userId, userId))
    return factor
  }

  app.post<{ Body: { code: string } }>(
    '/api/session/second-factor',
    {
      config: { access: 'session:pending', rateLimit: failures(10) },
      schema: {
        summary: 'Completes the sign-in with a code of the authenticator app',
        body: codeBody,
        response: { 200: complete, 401: refusal('INVALID_CODE', 'UNAUTHENTICATED'), 429: rateLimited },
      },
    },
    async (request, reply) => {
      const current = sessionOf(request)
      const { userId } = current
      const opened = await trySecondFactor(current, async () => {
        const factor = await factorOf(userId)
        if (!factor?.confirmedAt) return null
        const secret = openTotpSecret(config.secretKey, userId, factor.secret)
        const step = verifyTotp(secret, request.body.code, { lastStep: factor.lastStep })
        if (step === null) return null
        return authDb.transaction(async (tx) => {
          await holdSession(tx, current)
          // Of two requests with one code, only the first moves the step forward.
          const used = await tx
            .update(totp)
            .set({ lastStep: step })
            .where(and(eq(totp.userId, userId), eq(totp.secretEncrypted, factor.secret), lt(totp.lastStep, step)))
            .returning({ userId: totp.userId })
          return used.length === 0 ? null : replaceSession(tx, current, 'password+totp')
        })
      })
      setSessionCookie(reply, config.publicUrl, opened)
      return { next: null }
    },
  )

  app.post<{ Body: { code: string } }>(
    '/api/session/recovery-code',
    {
      config: { access: 'session:pending', rateLimit: failures(10) },
      schema: {
        summary: 'Completes the sign-in with a recovery code, which works once',
        body: codeBody,
        response: { 200: complete, 401: refusal('INVALID_CODE', 'UNAUTHENTICATED'), 429: rateLimited },
      },
    },
    async (request, reply) => {
      const current = sessionOf(request)
      const codeHash = hashRecoveryCode(helpers.recoveryKey, request.body.code)
      const isThisCode = and(eq(recoveryCode.userId, current.userId), eq(recoveryCode.codeHash, codeHash))
      const opened = await trySecondFactor(current, () =>
        authDb.transaction(async (tx) => {
          await holdSession(tx, current)
          const used = await tx
            .update(recoveryCode)
            .set({ usedAt: sql`now()` })
            .where(and(isThisCode, isNull(recoveryCode.usedAt)))
            .returning({ id: recoveryCode.id })
          return used.length === 0 ? null : replaceSession(tx, current, 'password+recovery')
        }),
      )
      setSessionCookie(reply, config.publicUrl, opened)
      return { next: null }
    },
  )

  app.post(
    '/api/second-factor/setup',
    {
      config: { access: 'session:pending', rateLimit: failures(10) },
      schema: {
        summary: 'Gives a new secret for the authenticator app, in place of one that was not confirmed',
        response: {
          200: object({ uri: text, secret: text }),
          401: refusal('UNAUTHENTICATED'),
          409: refusal('SECOND_FACTOR_ALREADY_SET'),
          429: rateLimited,
        },
      },
    },
    async (request) => {
      const { id: userId, email } = await personOfSession(sessionOf(request))
      const secret = newTotpSecret()
      const secretEncrypted = sealTotpSecret(config.secretKey, userId, secret)
      const stored = await authDb
        .insert(totp)
        .values({ userId, secretEncrypted })
        .onConflictDoUpdate({
          target: totp.userId,
          set: { secretEncrypted, createdAt: sql`now()` },
          setWhere: isNull(totp.confirmedAt),
        })
        .returning({ userId: totp.userId })
      if (stored.length === 0) refuse(409, 'SECOND_FACTOR_ALREADY_SET')
      return { uri: totpUri(secret, email), secret: base32Encode(secret) }
    },
  )

  app.post<{ Body: { code: string } }>(
    '/api/second-factor/confirm',
    {
      config: { access: 'session:pending', rateLimit: failures(10) },
      schema: {
        summary: 'Turns the second factor on with a first code, and completes the sign-in',
        body: codeBody,
        response: {
          200: recoveryCodes,
          401: refusal('INVALID_CODE', 'UNAUTHENTICATED'),
          409: refusal('SECOND_FACTOR_ALREADY_SET'),
          429: rateLimited,
        },
      },
    },
    async (request, reply) => {
      const current = sessionOf(request)
      const { userId } = current
      const person = await personOfSession(current)
      const factor = await factorOf(userId)
      if (factor?.confirmedAt) refuse(409, 'SECOND_FACTOR_ALREADY_SET')
      const { opened, codes } = await trySecondFactor(current, async () => {
        if (!factor) return null
        const step = verifyTotp(openTotpSecret(config.secretKey, userId, factor.secret), request.body.code)
        if (step === null) return null
        return authDb.transaction(async (tx) => {
          await sessions.revokeAllOf(tx, userId, { except: current.id })
          await holdSession(tx, current)
          const confirmed = await tx
            .update(totp)
            .set({ confirmedAt: sql`now()`, lastStep: step })
            .where(and(eq(totp.userId, userId), isNull(totp.confirmedAt), eq(totp.secretEncrypted, factor.secret)))
            .returning({ userId: totp.userId })
          // Another session of the person started over since the code was checked. This undoes the revocation too.
          if (confirmed.length === 0) refuse(401, 'INVALID_CODE')
          const codes = await renewRecoveryCodes(tx, userId)
          const opened = await replaceSession(tx, current, 'password+totp')
          await tell(tx, person, 'second-factor.enrolled', 'second-factor-changed')
          return { opened, codes }
        })
      })
      outbox.dispatchSoon()
      setSessionCookie(reply, config.publicUrl, opened)
      return { recoveryCodes: codes }
    },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The account
// ---------------------------------------------------------------------------------------------------------------------

function accountRoutes(app: FastifyInstance, deps: Deps, helpers: Helpers): void {
  const { authDb, config, outbox, sessions } = deps
  const { confirmPassword, holdSession, personOfSession, renewRecoveryCodes, replaceSession, tell } = helpers
  const passwordPrompt = { access: 'session:password', rateLimit: failures(10) } as const
  const wrongPassword = refusal('INVALID_CREDENTIALS', 'UNAUTHENTICATED')

  app.post<{ Body: { password: string } }>(
    '/api/account/recovery-codes',
    {
      config: passwordPrompt,
      schema: {
        summary: 'Replaces the recovery codes',
        body: passwordBody,
        response: { 200: recoveryCodes, 401: wrongPassword, 429: rateLimited },
      },
    },
    async (request) => {
      const current = sessionOf(request)
      const person = await confirmPassword(request, request.body.password)
      const codes = await authDb.transaction(async (tx) => {
        // Of two requests at once, the second must see the codes of the first to replace them.
        await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, person.id)).for('update')
        await holdSession(tx, current)
        const renewed = await renewRecoveryCodes(tx, person.id)
        await tell(tx, person, 'second-factor.recovery-codes-renewed', 'second-factor-changed')
        return renewed
      })
      outbox.dispatchSoon()
      return { recoveryCodes: codes }
    },
  )

  app.post<{ Body: { password: string } }>(
    '/api/account/second-factor/reset',
    {
      config: passwordPrompt,
      schema: {
        summary: 'Removes the second factor, which must then be set up again',
        body: passwordBody,
        response: {
          200: object({ next: { type: 'string', enum: ['second-factor-setup'] } }),
          401: wrongPassword,
          429: rateLimited,
        },
      },
    },
    async (request, reply) => {
      const current = sessionOf(request)
      const person = await confirmPassword(request, request.body.password)
      const opened = await authDb.transaction(async (tx) => {
        await sessions.revokeAllOf(tx, person.id, { except: current.id })
        await holdSession(tx, current)
        await tx.delete(totp).where(eq(totp.userId, person.id))
        await tx.delete(recoveryCode).where(eq(recoveryCode.userId, person.id))
        const pending = await replaceSession(tx, current, 'password')
        await tell(tx, person, 'second-factor.reset', 'second-factor-changed')
        return pending
      })
      outbox.dispatchSoon()
      setSessionCookie(reply, config.publicUrl, opened)
      return { next: 'second-factor-setup' }
    },
  )

  app.post<{ Body: { currentPassword: string; newPassword: string } }>(
    '/api/account/password',
    {
      config: passwordPrompt,
      schema: {
        summary: 'Changes the password, and ends the other sessions',
        body: object({ currentPassword: password, newPassword: password }),
        response: { 204: nothing, 401: wrongPassword, 422: weakPassword, 429: rateLimited },
      },
    },
    async (request, reply) => {
      const { currentPassword, newPassword } = request.body
      const current = sessionOf(request)
      const person = await confirmPassword(request, currentPassword)
      refuseWeakPassword(newPassword, person.email)
      const passwordHash = await hashPassword(newPassword)
      await authDb.transaction(async (tx) => {
        await sessions.revokeAllOf(tx, person.id, { except: current.id })
        await holdSession(tx, current)
        const changed = await tx
          .update(authUser)
          .set({ passwordHash, passwordChangedAt: sql`now()` })
          .where(and(eq(authUser.id, person.id), eq(authUser.passwordHash, person.passwordHash)))
          .returning({ id: authUser.id })
        // This session changed the password since it was checked.
        if (changed.length === 0) refuse(401, 'INVALID_CREDENTIALS')
        await helpers.useEveryLink(tx, person.id)
        await tell(tx, person, 'password.changed', 'password-changed')
      })
      outbox.dispatchSoon()
      return reply.code(204).send()
    },
  )

  app.patch<{ Body: { name?: string; locale?: Locale } }>(
    '/api/account',
    {
      config: { access: 'session' },
      schema: {
        summary: 'Changes the name or the language of the person',
        body: { type: 'object', additionalProperties: false, minProperties: 1, properties: { name: text, locale } },
        response: {
          200: object({ user }),
          400: refusal('INVALID_REQUEST'),
          401: refusal('UNAUTHENTICATED'),
          403: refusal('PASSWORD_SESSION_REQUIRED'),
        },
      },
    },
    async (request) => {
      const current = sessionOf(request)
      const { name, locale } = request.body
      // The name is seen in every company of the person, and a provider answers for one.
      if (name !== undefined && current.ssoCompanyId !== null) refuse(403, 'PASSWORD_SESSION_REQUIRED')
      const parsedName = name === undefined ? undefined : (parseName(name) ?? refuse(400, 'INVALID_REQUEST'))
      const isThisPerson = eq(authUser.id, current.userId)
      await authDb.transaction(async (tx) => {
        const [before] = await tx
          .select({ name: authUser.name })
          .from(authUser)
          .where(isThisPerson)
          .for('no key update')
        if (!before) return
        await tx
          .update(authUser)
          .set({ ...(parsedName !== undefined && { name: parsedName }), ...(locale !== undefined && { locale }) })
          .where(isThisPerson)
        if (parsedName === undefined || parsedName === before.name) return
        // A person could take the name of a colleague, and then ask for money: the log of each company keeps both.
        const data = { previousName: before.name, name: parsedName }
        await outbox.queueWork(tx, { kind: 'account-event', userId: current.userId, action: 'name.changed', data })
      })
      outbox.dispatchSoon()
      return { user: shown(await personOfSession(current)) }
    },
  )

  app.get(
    '/api/account/sessions',
    {
      config: { access: 'session' },
      schema: {
        summary: 'Lists the sessions of the person or, from single sign-on, those of the same company',
        response: {
          200: object({
            sessions: {
              type: 'array',
              items: object({ id, method, createdAt: time, lastSeenAt: time, current: { type: 'boolean' } }),
            },
          }),
          401: refusal('UNAUTHENTICATED'),
        },
      },
    },
    async (request) => {
      const current = sessionOf(request)
      const { id, method, createdAt, lastSeenAt } = session
      const found = await authDb
        .select({ id, method, createdAt, lastSeenAt })
        .from(session)
        .where(sessionsInReach(current))
        .orderBy(desc(lastSeenAt), desc(createdAt))
      return { sessions: found.map((row) => ({ ...row, current: row.id === current.id })) }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/api/account/sessions/:id',
    {
      config: { access: 'session' },
      schema: {
        summary: 'Ends one of the sessions that the list shows',
        params: object({ id }),
        response: { 204: nothing, 401: refusal('UNAUTHENTICATED'), 404: refusal('NOT_FOUND') },
      },
    },
    async (request, reply) => {
      const current = sessionOf(request)
      const [ended] = await authDb
        .update(session)
        .set({ revokedAt: sql`now()` })
        .where(and(eq(session.id, request.params.id), sessionsInReach(current)))
        .returning({ id: session.id })
      if (!ended) return refuse(404, 'NOT_FOUND')
      if (ended.id === current.id) clearSessionCookie(reply, config.publicUrl)
      return reply.code(204).send()
    },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The reset of a password
// ---------------------------------------------------------------------------------------------------------------------

function resetRoutes(app: FastifyInstance, deps: Deps, helpers: Helpers): void {
  const { authDb, config, outbox, sessions } = deps
  const { personOf, personOfLink, queueLink, tell, useEveryLink, useLink } = helpers

  // The request does the same for every address. Whether anyone has it is only looked up here, after the answer.
  outbox.handle('password-forgot', async (work) => {
    const address = parseEmail(work.email)
    const person = address && (await personOf(address))
    if (!person) return
    const through = person.passwordHash === null ? await companiesToSignInThrough(deps, person, work.invitedTo) : null
    await authDb.transaction(async (tx) => {
      if (through === null) return queueLink(tx, person, 'reset-password')
      const { email: to, locale } = person
      const data = { companyName: through.join(', '), link: `${config.publicUrl.origin}/sign-in` }
      return outbox.queueEmail(tx, { to, locale, template: 'use-company-sign-in', data })
    })
    outbox.dispatchSoon()
  })

  app.post<{ Body: { email: string } }>(
    '/api/password/forgot',
    {
      config: { access: 'public', rateLimit: all(ATTEMPTS_OF_CLIENT) },
      schema: {
        summary: 'Sends a link to choose a password if the address has an account, or says how it signs in',
        body: object({ email }),
        response: { 200: done, 429: rateLimited },
      },
    },
    async (request) => {
      const address = parseEmail(request.body.email)
      if (address) await askForPasswordLink(deps, address.normalized)
      return { ok: true }
    },
  )

  app.post<{ Body: { token: string; password: string } }>(
    '/api/password/reset',
    {
      config: { access: 'public', rateLimit: failures(10) },
      schema: {
        summary: 'Sets a new password with the link of an email, and ends every session',
        body: linkBody,
        response: { 204: nothing, 400: refusal('INVALID_TOKEN'), 422: weakPassword, 429: rateLimited },
      },
    },
    async (request, reply) => {
      const { token, password } = request.body
      const person = await personOfLink(token, 'reset-password')
      refuseWeakPassword(password, person.email)
      // Hashing takes a while, so it is done before the transaction, which checks the link again.
      const passwordHash = await hashPassword(password)
      await authDb.transaction(async (tx) => {
        await sessions.revokeAllOf(tx, person.id)
        await useLink(tx, token, 'reset-password')
        await tx
          .update(authUser)
          .set({
            passwordHash,
            passwordChangedAt: sql`now()`,
            passwordAddedAt: sql`case when ${authUser.passwordHash} is null then now() else ${authUser.passwordAddedAt} end`,
            // The link came through the mailbox.
            emailVerifiedAt: sql`coalesce(${authUser.emailVerifiedAt}, now())`,
          })
          .where(eq(authUser.id, person.id))
        await useEveryLink(tx, person.id)
        await tell(tx, person, 'password.reset', 'password-changed')
      })
      outbox.dispatchSoon()
      return reply.code(204).send()
    },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Sign-up, while it is open
// ---------------------------------------------------------------------------------------------------------------------

function signUpRoutes(app: FastifyInstance, { authDb, limiter, outbox }: Deps, helpers: Helpers): void {
  const { checkPassword, personOfId, personOfLink, queueLink, useLink } = helpers

  // Someone who signs in before they confirm their address is sent the link again. It counts as one more sign-up, so a
  // stranger cannot fill the mailbox. The links that were sent before keep working.
  outbox.handle('refused-sign-in', async ({ unverifiedUserId }) => {
    const person = unverifiedUserId === null ? null : await personOfId(unverifiedUserId)
    if (!person || person.verified) return
    if (!(await limiter.hit(SIGN_UP_EMAILS, person.emailNormalized)).allowed) return
    await authDb.transaction((tx) => queueLink(tx, person, 'verify-email'))
    outbox.dispatchSoon()
  })

  app.post<{ Body: { name: string; email: string; password: string; locale: Locale } }>(
    '/api/sign-up',
    {
      config: { access: 'public', rateLimit: all(5, HOUR) },
      schema: {
        summary: 'Creates an account that works once its address is confirmed',
        body: object({ name: text, email, password, locale }),
        response: {
          200: done,
          400: refusal('INVALID_REQUEST'),
          409: refusal('SETUP_NEEDED'),
          422: weakPassword,
          429: rateLimited,
        },
      },
    },
    async (request) => {
      const { password, locale } = request.body
      const [company] = await authDb.select({ id: authCompany.id }).from(authCompany).limit(1)
      if (!company) refuse(409, 'SETUP_NEEDED')
      const name = parseName(request.body.name) ?? refuse(400, 'INVALID_REQUEST')
      const { address, normalized } = parseEmail(request.body.email) ?? refuse(400, 'INVALID_REQUEST')
      refuseWeakPassword(password, address)
      // Also when the address is taken, so that the time of the answer does not tell.
      const passwordHash = await hashPassword(password)
      // Past the limit nothing changes: the last link that was sent must keep working.
      if (!(await limiter.hit(SIGN_UP_EMAILS, normalized)).allowed) return { ok: true }
      await authDb.transaction(async (tx) => {
        if ((await findAccount(tx, normalized))?.verified) return
        // Nobody proved the address for the account that has it, so that account gives way, with all it holds.
        await tx.delete(authUser).where(and(eq(authUser.emailNormalized, normalized), isNull(authUser.emailVerifiedAt)))
        const [created] = await tx
          .insert(authUser)
          .values({ email: address, emailNormalized: normalized, name, locale, passwordHash })
          .onConflictDoNothing({ target: authUser.emailNormalized })
          .returning({ id: authUser.id })
        if (created) await queueLink(tx, { id: created.id, email: address, locale }, 'verify-email')
      })
      outbox.dispatchSoon()
      return { ok: true }
    },
  )

  app.post<{ Body: { token: string; password: string } }>(
    '/api/email/verify',
    {
      config: { access: 'public', rateLimit: failures(10) },
      schema: {
        summary: 'Confirms the address of a new account with the link of an email and the password of the account',
        body: linkBody,
        response: {
          204: nothing,
          400: refusal('INVALID_TOKEN'),
          401: refusal('INVALID_CREDENTIALS'),
          429: rateLimited,
        },
      },
    },
    async (request, reply) => {
      const { token, password } = request.body
      const found = await personOfLink(token, 'verify-email')
      // A stranger may have signed up with the address. Its owner, who opens the link, does not know this password.
      const person = await checkPassword(request, { address: found.emailNormalized, person: found, password })
      if (!person) return refuse(401, 'INVALID_CREDENTIALS')
      await authDb.transaction(async (tx) => {
        const verified = await tx
          .update(authUser)
          .set({ emailVerifiedAt: sql`now()` })
          .where(and(eq(authUser.id, person.id), eq(authUser.passwordHash, person.passwordHash)))
          .returning({ id: authUser.id })
        if (verified.length === 0) refuse(401, 'INVALID_CREDENTIALS')
        await useLink(tx, token, 'verify-email')
      })
      return reply.code(204).send()
    },
  )
}
