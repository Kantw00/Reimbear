import { randomUUID } from 'node:crypto'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { decryptSecret, deriveKey, encryptSecret } from '../../crypto/secrets.ts'
import { ssoFlow } from '../../db/auth-schema.ts'
import { withCompany } from '../../db/with-company.ts'
import type { Deps } from '../../deps.ts'
import type { Locale } from '../../jobs/email.ts'
import { flowCookieName } from '../cookies.ts'
import { hashToken, newToken } from '../tokens.ts'
import type { ProviderRow } from './providers.ts'

const LIFETIME_SECONDS = 600

/** A sign-in, or the test of a provider, that was started in this browser and has come back from the provider. */
export type FlowRow = {
  id: string
  providerId: string
  purpose: 'sign-in' | 'test'
  /** That of the provider when the flow started. */
  configVersion: number
  returnTo: string
  locale: Locale | null
  /** The administrator who started a test. */
  startedBy: string | null
  nonce: string | null
  pkceVerifier: string | null
}

const flowKey = (deps: Deps) => deriveKey(deps.config.secretKey, 'sso-flow')
const verifierContext = (flowId: string) => `sso-flow:${flowId}:pkce-verifier`

/**
 * Stores what is needed when the provider sends the browser back, and gives the browser the cookie without which nobody
 * can finish. `returnTo` was made by `returnPath`. A browser has one flow at a time: a second one replaces the cookie.
 */
export async function startFlow(
  deps: Deps,
  reply: FastifyReply,
  input: {
    provider: ProviderRow
    purpose: 'sign-in' | 'test'
    returnTo: string
    locale?: Locale
    startedBy?: string
    samlRequestId?: string
    oidc?: { state: string; nonce: string; pkceVerifier: string }
  },
): Promise<void> {
  const { provider, purpose, returnTo, locale, startedBy, samlRequestId, oidc } = input
  const id = randomUUID()
  const { token, hash } = newToken()
  await withCompany(deps.authDb, provider.companyId, (tx) =>
    tx.insert(ssoFlow).values({
      id,
      providerId: provider.id,
      purpose,
      configVersion: provider.configVersion,
      requestId: samlRequestId ?? null,
      stateHash: oidc ? hashToken(oidc.state) : null,
      nonce: oidc?.nonce ?? null,
      pkceVerifierEncrypted: oidc ? encryptSecret(flowKey(deps), oidc.pkceVerifier, verifierContext(id)) : null,
      browserHash: hash,
      returnTo,
      locale: locale ?? null,
      startedBy: startedBy ?? null,
      expiresAt: sql`now() + make_interval(secs => ${LIFETIME_SECONDS})`,
    }),
  )
  setFlowCookie(deps, reply, { token, maxAge: LIFETIME_SECONDS, isPosted: samlRequestId !== undefined })
}

/** Makes the browser forget its flow, which is over. */
export function clearFlowCookie(deps: Deps, reply: FastifyReply): void {
  setFlowCookie(deps, reply, { token: '', maxAge: 0, isPosted: false })
}

function setFlowCookie(
  deps: Deps,
  reply: FastifyReply,
  { token, maxAge, isPosted }: { token: string; maxAge: number; isPosted: boolean },
): void {
  const { publicUrl } = deps.config
  const secure = publicUrl.protocol === 'https:'
  // A SAML provider answers with a form that its own page posts, and a browser sends no `Lax` cookie with that. It
  // accepts `None` with HTTPS only.
  const sameSite = isPosted && secure ? 'none' : 'lax'
  reply.setCookie(flowCookieName(publicUrl), token, { maxAge, path: '/', httpOnly: true, secure, sameSite })
}

/**
 * The flow that a response of a provider belongs to, or null unless this browser started it at this provider.
 *
 * By the state of OpenID Connect, the flow is used up: a second response finds nothing. By the id of a SAML request it
 * is only read, because the check of the response has just used it up.
 */
export async function flowOfBrowser(
  deps: Deps,
  request: FastifyRequest,
  where: { providerId: string; samlRequestId: string } | { providerId: string; oidcState: string },
): Promise<FlowRow | null> {
  const token = request.cookies[flowCookieName(deps.config.publicUrl)]
  if (!token) return null
  const ofBrowser = and(eq(ssoFlow.providerId, where.providerId), eq(ssoFlow.browserHash, hashToken(token)))
  const [flow] =
    'oidcState' in where
      ? await deps.authDb
          .update(ssoFlow)
          .set({ consumedAt: sql`now()` })
          .where(
            and(
              eq(ssoFlow.stateHash, hashToken(where.oidcState)),
              ofBrowser,
              isNull(ssoFlow.consumedAt),
              gt(ssoFlow.expiresAt, sql`now()`),
            ),
          )
          .returning()
      : await deps.authDb
          .select()
          .from(ssoFlow)
          .where(and(eq(ssoFlow.requestId, where.samlRequestId), ofBrowser))
  if (!flow) return null
  const { id, providerId, purpose, configVersion, returnTo, locale, startedBy, nonce, pkceVerifierEncrypted } = flow
  const pkceVerifier =
    pkceVerifierEncrypted === null ? null : decryptSecret(flowKey(deps), pkceVerifierEncrypted, verifierContext(id))
  return { id, providerId, purpose, configVersion, returnTo, locale, startedBy, nonce, pkceVerifier }
}
