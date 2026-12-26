import { and, eq, gte, sql } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { startPasswordAttempt } from '../auth/password-attempts.ts'
import { verifyPassword } from '../auth/passwords.ts'
import { clientSubject } from '../auth/rate-limit.ts'
import type { SessionInfo } from '../auth/sessions.ts'
import { authUser, session as sessionTable } from '../db/auth-schema.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'

/**
 * Makes sure that whoever sends the request is the person of the session, and not someone who took it over: with the
 * password, or for a session of an identity provider, which has none, by a sign-in of the last ten minutes. Without
 * either it throws 403 `PROOF_NEEDED`, and for a wrong password 403 `INVALID_CREDENTIALS`. The fifth wrong one ends the
 * session.
 *
 * Call it before the transaction of the change: it counts whatever becomes of the request. The route declares a rate
 * limit, because its body holds a password.
 */
export async function requireFreshProof(
  deps: Deps,
  request: FastifyRequest,
  password: string | undefined,
): Promise<void> {
  const { session } = request
  if (!session) throw new Error('The route has no session')
  if (session.method === 'saml' || session.method === 'oidc') {
    if (!(await isRecent(deps, session))) throw new ApiError(403, 'PROOF_NEEDED')
    return
  }
  if (password === undefined) throw new ApiError(403, 'PROOF_NEEDED')
  await checkPassword(deps, session, clientSubject(request.ip), password)
}

/** By the clock of the database, which wrote when the session began. */
async function isRecent({ authDb }: Deps, { id }: SessionInfo): Promise<boolean> {
  const found = await authDb
    .select({ id: sessionTable.id })
    .from(sessionTable)
    .where(and(eq(sessionTable.id, id), gte(sessionTable.createdAt, sql`now() - interval '10 minutes'`)))
  return found.length > 0
}

async function checkPassword(deps: Deps, session: SessionInfo, client: string, password: string): Promise<void> {
  const [account] = await deps.authDb
    .select({ address: authUser.emailNormalized, passwordHash: authUser.passwordHash })
    .from(authUser)
    .where(eq(authUser.id, session.userId))
  if (!account) throw new Error('The person of the session was not found')

  // Counted with the attempts to sign in, and before the check, so that attempts at the same moment cannot pass the
  // limit together.
  const attempt = await startPasswordAttempt(deps.limiter, { client, address: account.address })
  let isRight = false
  try {
    isRight = await verifyPassword(account.passwordHash, password)
  } finally {
    await (isRight ? attempt.refund() : attempt.fail())
  }
  if (isRight) return
  await deps.sessions.recordFailure(session.id)
  throw new ApiError(403, 'INVALID_CREDENTIALS')
}
