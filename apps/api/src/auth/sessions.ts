import { and, eq, gt, inArray, isNotNull, isNull, lte, ne, type SQL, sql } from 'drizzle-orm'
import { authUser, session, totp } from '../db/auth-schema.ts'
import type { Db, Tx } from '../db/client.ts'
import { hashToken, newToken } from './tokens.ts'

/**
 * How the person signed in. A `password` session still owes the second factor: it exists to take that step, and gives
 * access to nothing else.
 */
export type SessionMethod = 'password' | 'password+totp' | 'password+recovery' | 'saml' | 'oidc'

export type SessionInfo = {
  id: string
  userId: string
  method: SessionMethod
  /** The provider that a `saml` or `oidc` session comes from, and the company of that provider. */
  ssoProviderId: string | null
  ssoCompanyId: string | null
  createdAt: Date
  /** Whether the person has a confirmed second factor, whatever this session went through. */
  hasSecondFactor: boolean
}

/** A session that was just opened. The token goes to the browser, and nowhere else. */
export type NewSession = { token: string; maxAgeSeconds: number }

/**
 * Opens, finds and ends sessions. `on` is the handle of the identity role or a transaction of it, so that a session can
 * begin or end with the change that causes it.
 */
export type Sessions = {
  /**
   * Opens a session. `sso` is given exactly for `saml` and `oidc`: the database refuses anything else.
   *
   * `revokeAllOf` cannot end a session that opens after it, so a sign-in that checked a password must not open one with
   * a password that was changed since. In the transaction that opens the session, it reads the password hash of the
   * person again `for key share`, and refuses unless it is the one that it checked. That read waits for a
   * `revokeAllOf` under way. A transaction that also changes the row of the person does so before this read.
   */
  create(
    on: Db | Tx,
    input: { userId: string; method: SessionMethod; sso?: { providerId: string; companyId: string } },
  ): Promise<NewSession>
  /**
   * Ends a session and opens another one for the same person, so that a token seen before the second factor is worthless
   * after it. Throws unless the old session is live, belongs to that person, and may become the new one.
   */
  replace(tx: Tx, oldSessionId: string, input: { userId: string; method: SessionMethod }): Promise<NewSession>
  /** The live session of a token, or null. Being found counts as use, and puts off the end of an unused session. */
  find(token: string): Promise<SessionInfo | null>
  /**
   * Counts a wrong code or a wrong password typed in this session. The fifth ends it. `ended` says whether the session
   * is over, also when it already was. The count is kept whatever happens to the request, so this takes no transaction.
   */
  recordFailure(sessionId: string): Promise<{ ended: boolean }>
  revoke(on: Db | Tx, sessionId: string): Promise<void>
  /**
   * Ends the sessions of a person, and returns how many. The options leave some out: the session `except`, those that
   * were opened in another way than `onlyMethod`, and those that do not come from a provider of `ssoCompanyId`.
   *
   * It waits for the sessions of the person that are being opened, and ends them too. Until its transaction ends, no
   * other one opens a session for the person. In a transaction that also opens a session, or writes another row that
   * refers to the person, it comes first: two transactions that did the opposite could block each other.
   */
  revokeAllOf(
    on: Db | Tx,
    userId: string,
    options?: { except?: string; onlyMethod?: 'password'; ssoCompanyId?: string },
  ): Promise<number>
}

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** For how many seconds a session lives without being used, and in all. */
const LIFETIMES: Record<SessionMethod, { idle: number; absolute: number }> = {
  password: { idle: 10 * MINUTE, absolute: 10 * MINUTE },
  'password+totp': { idle: 12 * HOUR, absolute: 7 * DAY },
  'password+recovery': { idle: 12 * HOUR, absolute: 7 * DAY },
  saml: { idle: 12 * HOUR, absolute: 12 * HOUR },
  oidc: { idle: 12 * HOUR, absolute: 12 * HOUR },
}

/**
 * The sessions that each kind may take the place of. A session of an identity provider is in none: it opens one company,
 * and a password session opens every company of the person.
 */
const MAY_REPLACE: Record<SessionMethod, readonly SessionMethod[]> = {
  // For someone who sets up the second factor again. Not for a session that owes it: that would give it ten new minutes
  // and forget its failures.
  password: ['password+totp', 'password+recovery'],
  'password+totp': ['password'],
  'password+recovery': ['password'],
  saml: [],
  oidc: [],
}

const MAX_FAILURES = 5

const USE_INTERVAL_SECONDS = MINUTE

/** Every time is the database's: servers may disagree on what time it is. */
function secondsFromNow(seconds: number): SQL<Date> {
  return sql`now() + make_interval(secs => ${seconds})`
}

const isLive = and(
  isNull(session.revokedAt),
  gt(session.idleExpiresAt, sql`now()`),
  gt(session.absoluteExpiresAt, sql`now()`),
)

export function createSessions(authDb: Db): Sessions {
  const create: Sessions['create'] = async (on, { userId, method, sso }) => {
    const { token, hash } = newToken()
    const { idle, absolute } = LIFETIMES[method]
    await on.insert(session).values({
      tokenHash: hash,
      userId,
      method,
      ssoProviderId: sso?.providerId ?? null,
      ssoCompanyId: sso?.companyId ?? null,
      idleExpiresAt: secondsFromNow(idle),
      absoluteExpiresAt: secondsFromNow(absolute),
    })
    return { token, maxAgeSeconds: absolute }
  }

  return {
    create,

    async replace(tx, oldSessionId, { userId, method }) {
      // The person before the session, as in `revokeAllOf`: in the other order, the two could block each other.
      await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, userId)).for('key share')
      const replaced = await tx
        .update(session)
        .set({ revokedAt: sql`now()` })
        .where(
          and(
            eq(session.id, oldSessionId),
            eq(session.userId, userId),
            inArray(session.method, [...MAY_REPLACE[method]]),
            isLive,
          ),
        )
        .returning({ id: session.id })
      if (replaced.length === 0) throw new Error('The session cannot be replaced')
      return create(tx, { userId, method })
    },

    async find(token) {
      const [found] = await authDb
        .select({
          id: session.id,
          userId: session.userId,
          method: session.method,
          ssoProviderId: session.ssoProviderId,
          ssoCompanyId: session.ssoCompanyId,
          createdAt: session.createdAt,
          hasSecondFactor: sql<boolean>`${isNotNull(totp.confirmedAt)}`,
          isUseDue: sql<boolean>`${lte(session.lastSeenAt, secondsFromNow(-USE_INTERVAL_SECONDS))}`,
        })
        .from(session)
        .leftJoin(totp, eq(totp.userId, session.userId))
        .where(and(eq(session.tokenHash, hashToken(token)), isLive))
      if (!found) return null
      const { isUseDue, ...info } = found
      if (isUseDue) {
        const { idle } = LIFETIMES[info.method]
        await authDb
          .update(session)
          .set({
            lastSeenAt: sql`now()`,
            idleExpiresAt: sql`least(${secondsFromNow(idle)}, ${session.absoluteExpiresAt})`,
          })
          // Checked again: of several requests at once, one writes.
          .where(and(eq(session.id, info.id), lte(session.lastSeenAt, secondsFromNow(-USE_INTERVAL_SECONDS))))
      }
      return info
    },

    async recordFailure(sessionId) {
      const [counted] = await authDb
        .update(session)
        .set({
          failures: sql`${session.failures} + 1`,
          revokedAt: sql`case when ${session.failures} + 1 >= ${MAX_FAILURES} then now() end`,
        })
        .where(and(eq(session.id, sessionId), isLive))
        .returning({ revokedAt: session.revokedAt })
      return { ended: counted === undefined || counted.revokedAt !== null }
    },

    async revoke(on, sessionId) {
      await on
        .update(session)
        .set({ revokedAt: sql`now()` })
        .where(and(eq(session.id, sessionId), isNull(session.revokedAt)))
    },

    async revokeAllOf(on, userId, { except, onlyMethod, ssoCompanyId } = {}) {
      // On a transaction, this is a savepoint of it, and the lock stays until the transaction ends.
      return on.transaction(async (tx) => {
        // Every new session holds its person `for key share` until it is committed, because it refers to that row. This
        // lock waits for those, and the next statement sees them. One statement for both would miss them.
        await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, userId)).for('update')
        const revoked = await tx
          .update(session)
          .set({ revokedAt: sql`now()` })
          .where(
            and(
              eq(session.userId, userId),
              isNull(session.revokedAt),
              except === undefined ? undefined : ne(session.id, except),
              onlyMethod === undefined ? undefined : eq(session.method, onlyMethod),
              ssoCompanyId === undefined ? undefined : eq(session.ssoCompanyId, ssoCompanyId),
            ),
          )
          .returning({ id: session.id })
        return revoked.length
      })
    },
  }
}
