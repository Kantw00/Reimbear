import { createHash } from 'node:crypto'
import type { CacheProvider } from '@node-saml/node-saml'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { ssoAssertionSeen, ssoFlow } from '../../db/auth-schema.ts'
import type { Db } from '../../db/client.ts'

/**
 * What the SAML library remembers for one provider: the requests that wait for a response, which are the flows, and the
 * assertions that were received. Each function is one statement, so that of two copies of a response that arrive at the
 * same moment, only one is accepted. They use the pool: call the library outside every scope.
 */
export function postgresSamlStore(authDb: Db, providerId: string): CacheProvider {
  const pending = (requestId: string) =>
    and(
      eq(ssoFlow.providerId, providerId),
      eq(ssoFlow.requestId, requestId),
      isNull(ssoFlow.consumedAt),
      gt(ssoFlow.expiresAt, sql`now()`),
    )

  async function consumeAsync(requestId: string): Promise<string | null> {
    if (!isStorable(requestId)) return null
    const [flow] = await authDb
      .update(ssoFlow)
      .set({ consumedAt: sql`now()` })
      .where(pending(requestId))
      .returning({ createdAt: ssoFlow.createdAt })
    return flow?.createdAt.toISOString() ?? null
  }

  return {
    /** `startFlow` stores the request, with what else belongs to the sign-in. */
    async saveAsync(_requestId, value) {
      return { value, createdAt: Date.now() }
    },
    async getAsync(requestId) {
      if (!isStorable(requestId)) return null
      const [flow] = await authDb.select({ createdAt: ssoFlow.createdAt }).from(ssoFlow).where(pending(requestId))
      return flow?.createdAt.toISOString() ?? null
    },
    consumeAsync,
    async removeAsync(requestId) {
      return requestId === null ? null : consumeAsync(requestId)
    },
    async saveIfAbsentAsync(assertion, _value, expiresAtMs) {
      // The provider chooses the id of an assertion, which can be longer than the index holds.
      const key = createHash('sha256').update(assertion).digest('base64url')
      const saved = await authDb
        .insert(ssoAssertionSeen)
        .values({ providerId, key, expiresAt: new Date(expiresAtMs) })
        .onConflictDoUpdate({
          target: [ssoAssertionSeen.providerId, ssoAssertionSeen.key],
          set: { expiresAt: sql`excluded.expires_at` },
          setWhere: sql`${ssoAssertionSeen.expiresAt} <= now()`,
        })
        .returning({ key: ssoAssertionSeen.key })
      return saved.length === 1
    },
  }
}

/** Anyone can send a response that names a request with a character that PostgreSQL refuses. It is none of ours. */
function isStorable(requestId: string): boolean {
  return !requestId.includes('\0')
}
