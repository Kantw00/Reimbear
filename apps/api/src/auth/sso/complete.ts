import { eq, sql } from 'drizzle-orm'
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify'
import { authUser, ssoProvider } from '../../db/auth-schema.ts'
import type { Tx } from '../../db/client.ts'
import { lockCompany, withCompany } from '../../db/with-company.ts'
import type { Deps } from '../../deps.ts'
import { ApiError, type SsoRefusal } from '../../errors.ts'
import { setSessionCookie } from '../cookies.ts'
import { parseEmail } from '../email-address.ts'
import type { NewSession } from '../sessions.ts'
import { stillAllowed } from '../still-allowed.ts'
import { clearFlowCookie, type FlowRow } from './flows.ts'
import { resolveSsoIdentity, type SsoAssertion, SsoRefused } from './linking.ts'
import type { ProviderRow } from './providers.ts'

/**
 * Finishes a flow whose response was verified: opens the session of a sign-in, or marks the provider tested. `flow` was
 * found by `flowOfBrowser`. Call it outside every scope.
 */
export async function completeSso(
  deps: Deps,
  reply: FastifyReply,
  input: { provider: ProviderRow; flow: FlowRow; assertion: SsoAssertion },
): Promise<FastifyReply> {
  const { flow, assertion } = input
  const { id: providerId, companyId } = input.provider
  const isTest = flow.purpose === 'test'
  let session: NewSession | null
  try {
    session = await withCompany(deps.authDb, companyId, async (tx) => {
      // A test writes the row of the provider. A sign-in only keeps it as it is until the session is there, so that a
      // provider that is being switched off either ends that session or prevents it.
      if (isTest) await lockCompany(tx, companyId)
      const [provider] = await tx
        .select()
        .from(ssoProvider)
        .where(eq(ssoProvider.id, providerId))
        .for(isTest ? 'update' : 'share')
      if (!provider?.enabled || provider.configVersion !== flow.configVersion) throw new SsoRefused('PROVIDER_CHANGED')
      if (isTest) {
        await recordTest(tx, deps, provider, flow, assertion)
        return null
      }
      const { userId } = await resolveSsoIdentity(tx, deps, provider, assertion, flow.locale)
      return deps.sessions.create(tx, { userId, method: provider.kind, sso: { providerId, companyId } })
    })
  } catch (error) {
    if (error instanceof SsoRefused) return refuseFlow(reply, flow, error.code)
    throw error
  }

  clearFlowCookie(deps, reply)
  if (session === null) return reply.redirect(`/settings/sso?tested=${providerId}`, 303)
  deps.outbox.dispatchSoon()
  setSessionCookie(reply, deps.config.publicUrl, session)
  return reply.redirect(flow.returnTo, 303)
}

/** Marks a provider tested if it vouched for the administrator who started the test. Creates nothing. */
async function recordTest(
  tx: Tx,
  deps: Deps,
  provider: ProviderRow,
  { startedBy }: FlowRow,
  assertion: SsoAssertion,
): Promise<void> {
  const { id, companyId, configVersion } = provider
  const email = parseEmail(assertion.email)
  if (!email) throw new SsoRefused('EMAIL_REQUIRED')
  // It would refuse every sign-in, and a tested provider can be made the only way in.
  if (assertion.emailVerified === false || assertion.emailVerified === 'false') {
    throw new SsoRefused('EMAIL_NOT_VERIFIED_BY_PROVIDER')
  }
  if (startedBy === null || !(await isAdministrator(tx, { companyId, userId: startedBy }, email.normalized))) {
    throw new SsoRefused('ADDRESS_MISMATCH')
  }
  await tx
    .update(ssoProvider)
    .set({ testedVersion: configVersion, testedAt: sql`now()`, testedBy: startedBy })
    .where(eq(ssoProvider.id, id))
  await deps.audit.recordEvent(tx, { companyId, actorId: startedBy, action: 'sso.provider-tested', targetId: id })
}

/** Whether an address is that of a person who, at this moment, may manage the settings of the company. */
async function isAdministrator(
  tx: Tx,
  person: { companyId: string; userId: string },
  normalized: string,
): Promise<boolean> {
  try {
    await stillAllowed(tx, person, 'settings.manage')
  } catch (error) {
    if (error instanceof ApiError) return false
    throw error
  }
  const [account] = await tx
    .select({ normalized: authUser.emailNormalized })
    .from(authUser)
    .where(eq(authUser.id, person.userId))
  return account?.normalized === normalized
}

/** Refuses a flow that was found: a test tells the administrator on the page of the settings, where it started. */
export function refuseFlow(reply: FastifyReply, flow: FlowRow, code: SsoRefusal): FastifyReply {
  if (flow.purpose === 'test') return reply.redirect(`/settings/sso?test_error=${code}`, 303)
  return refuseSso(reply, code)
}

/**
 * Answers a refusal with a page, because the browser came here from the provider and not from the web app. The page
 * leads to the sign-in page, which says what happened in the language of the person.
 */
export function refuseSso(
  reply: FastifyReply,
  code: SsoRefusal,
  statusCode: 400 | 403 | 429 = 403,
  retryAfter?: number,
): FastifyReply {
  const next = `/sign-in?sso_error=${code}${retryAfter === undefined ? '' : `&amp;retry_after=${retryAfter}`}`
  return reply
    .code(statusCode)
    .type('text/html; charset=utf-8')
    .send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="refresh" content="0; url=${next}">
<title>Sign-in refused</title>
</head>
<body>
<h1>Sign-in refused</h1>
<p><a href="${next}">Go back to the sign-in page</a></p>
</body>
</html>
`)
}

/**
 * Makes the error handler of a route that a provider sends the browser to: the refusals of the server itself, a limit
 * and a request that is not well formed, are pages there too. Any other error goes to the handler of the server.
 */
export function refusalPages(malformed: SsoRefusal) {
  return (error: Partial<FastifyError>, _request: FastifyRequest, reply: FastifyReply): void => {
    if (error instanceof ApiError && error.statusCode === 429) {
      const retryAfter = Number(error.extra.retryAfter)
      reply.header('retry-after', retryAfter)
      refuseSso(reply, 'RATE_LIMITED', 429, retryAfter)
    } else if (error.code?.startsWith('FST_ERR_') && error.statusCode === 400) {
      refuseSso(reply, malformed, 400)
    } else {
      throw error
    }
  }
}
