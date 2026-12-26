import { randomBytes } from 'node:crypto'
import { returnPath } from '@reimbear/core'
import { and, asc, eq, isNotNull } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authCompany, ssoDomain, ssoProvider } from '../../db/auth-schema.ts'
import { withCompany, withSsoDomain } from '../../db/with-company.ts'
import type { Deps } from '../../deps.ts'
import { errorCode } from '../../error-code.ts'
import { ApiError, refusal } from '../../errors.ts'
import { uuid } from '../../id-schema.ts'
import type { Locale } from '../../jobs/email.ts'
import { parseEmail } from '../email-address.ts'
import { completeSso, refusalPages, refuseFlow, refuseSso } from './complete.ts'
import { flowOfBrowser, startFlow } from './flows.ts'
import type { SsoAssertion } from './linking.ts'
import { finishOidc, startOidc } from './oidc.ts'
import { countOutbound } from './outbound-limit.ts'
import { clientSecretOf, loadProvider, type ProviderRow, verifiedDomainsOf } from './providers.ts'
import { samlStartUrl } from './saml.ts'

export const PUBLIC = { access: 'public', rateLimit: { max: 30, windowSeconds: 60, counts: 'all' } } as const

export const closed = (properties: object, required: readonly string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
})

const answer = (description: string, properties: object) => ({
  description,
  type: 'object',
  required: Object.keys(properties),
  properties,
})

export const text = { type: 'string' }
export const ofCompany = closed({ companyId: uuid, providerId: uuid }, ['companyId', 'providerId'])

const started = answer('The address at the identity provider to go to. The cookie of the answer is needed to return', {
  url: text,
})
export const page = (description: string) => ({ description, content: { 'text/html': { schema: text } } })

export type OfCompany = { Params: { companyId: string; providerId: string } }

/** A provider, with what it takes to talk to it: a client secret for OpenID Connect, and nothing for SAML. */
type Client = { provider: ProviderRow; clientSecret: string | null; hasVerifiedDomain: boolean }

/** Adds the routes to sign in with an identity provider. */
export async function ssoRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/api/sso/providers/:id/test',
    {
      config: { access: 'settings.manage' },
      schema: {
        summary: 'Starts a test of an identity provider, in which the administrator signs in there',
        params: closed({ id: uuid }, ['id']),
        response: {
          200: started,
          404: refusal('NOT_FOUND'),
          422: refusal('OIDC_DISCOVERY_FAILED'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request, reply) => {
      if (!request.member) throw new Error('The route has no member')
      const { companyId, userId } = request.member
      const client = await loadClient(deps, companyId, request.params.id)
      if (!client?.provider.enabled) throw new ApiError(404, 'NOT_FOUND')
      await countOutbound(deps, companyId)
      return begin(deps, request, reply, client, { purpose: 'test', returnTo: '/settings/sso', startedBy: userId })
    },
  )

  app.post<{ Body: { email: string } }>(
    '/api/sso/discover',
    {
      config: PUBLIC,
      schema: {
        summary: 'Finds the identity providers that serve the domain of an address',
        body: closed({ email: text }, ['email']),
        response: {
          200: answer('The providers, which are none for most addresses', {
            providers: {
              type: 'array',
              items: answer('An identity provider, and the company that a sign-in there opens', {
                companyId: uuid,
                companyName: text,
                providerId: uuid,
                name: text,
                kind: { type: 'string', enum: ['saml', 'oidc'] },
              }),
            },
          }),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => {
      const email = parseEmail(request.body.email)
      if (!email) throw new ApiError(400, 'INVALID_REQUEST')
      return { providers: await providersOf(deps, email.domain) }
    },
  )

  app.post<OfCompany & { Body: { returnTo?: string; locale?: Locale } }>(
    '/api/sso/:companyId/:providerId/start',
    {
      config: PUBLIC,
      schema: {
        summary: 'Starts a sign-in at an identity provider',
        params: ofCompany,
        body: closed({ returnTo: text, locale: { type: 'string', enum: ['en', 'fr', 'de', 'it'] } }),
        response: {
          200: started,
          404: refusal('NOT_FOUND'),
          422: refusal('OIDC_DISCOVERY_FAILED'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request, reply) => {
      const { companyId, providerId } = request.params
      const { returnTo, locale } = request.body
      const client = await loadClient(deps, companyId, providerId)
      if (!client?.provider.enabled || !client.hasVerifiedDomain) throw new ApiError(404, 'NOT_FOUND')
      return begin(deps, request, reply, client, {
        purpose: 'sign-in',
        returnTo: returnPath(returnTo),
        ...(locale === undefined ? {} : { locale }),
      })
    },
  )

  // The only GET that changes something, and it needs the cookie of the flow. No schema for the query: providers add
  // parameters of their own.
  app.get<OfCompany>(
    '/api/sso/:companyId/:providerId/oidc/callback',
    {
      config: PUBLIC,
      errorHandler: refusalPages('OIDC_REFUSED'),
      schema: {
        summary: 'Receives the browser from an OpenID Connect provider, and finishes the sign-in or the test',
        params: ofCompany,
        response: {
          303: { description: 'The session is open, or the test is over: go to the page of the address', type: 'null' },
          400: page('The address is not well formed'),
          403: page('The sign-in is refused. The page leads to the sign-in page, with a code of `SsoRefusal`'),
          429: page('Too many requests'),
        },
      },
    },
    async (request, reply) => {
      const { companyId, providerId } = request.params
      const { search, searchParams } = new URL(request.url, deps.config.publicUrl)
      const client = await loadClient(deps, companyId, providerId)
      const oidcState = searchParams.get('state')
      if (!client || client.clientSecret === null || !oidcState) return refuseSso(reply, 'OIDC_REFUSED')
      const flow = await flowOfBrowser(deps, request, { providerId, oidcState })
      if (!flow) return refuseSso(reply, 'OIDC_REFUSED')

      let assertion: SsoAssertion
      try {
        assertion = await finishOidc(deps, {
          provider: client.provider,
          clientSecret: client.clientSecret,
          flow,
          search,
        })
      } catch (error) {
        logProviderError(request, providerId, error)
        return refuseFlow(reply, flow, 'OIDC_REFUSED')
      }
      return completeSso(deps, reply, { provider: client.provider, flow, assertion })
    },
  )
}

/** Reads a provider of a company, or null. The database hides the providers of the others. */
async function loadClient(deps: Deps, companyId: string, providerId: string): Promise<Client | null> {
  return withCompany(deps.authDb, companyId, async (tx) => {
    const provider = await loadProvider(tx, providerId)
    if (!provider) return null
    const hasVerifiedDomain = (await verifiedDomainsOf(tx, provider.id)).length > 0
    const clientSecret = provider.kind === 'oidc' ? await clientSecretOf(tx, deps, provider) : null
    return { provider, clientSecret, hasVerifiedDomain }
  })
}

/** Starts a flow at a provider, and answers with the address to send the browser to. */
async function begin(
  deps: Deps,
  request: FastifyRequest,
  reply: FastifyReply,
  { provider, clientSecret }: Client,
  flow: { purpose: 'sign-in' | 'test'; returnTo: string; locale?: Locale; startedBy?: string },
): Promise<{ url: string }> {
  if (clientSecret === null) {
    const samlRequestId = `_${randomBytes(16).toString('hex')}`
    await startFlow(deps, reply, { provider, ...flow, samlRequestId })
    return { url: await samlStartUrl(deps, provider, samlRequestId) }
  }
  const { url, ...oidc } = await startOidc(deps, { provider, clientSecret }).catch((error: unknown) => {
    logProviderError(request, provider.id, error)
    throw new ApiError(422, 'OIDC_DISCOVERY_FAILED')
  })
  await startFlow(deps, reply, { provider, ...flow, oidc })
  return { url }
}

/** Messages of the library can hold what the provider sent, so only the code of an error is written. */
function logProviderError(request: FastifyRequest, providerId: string, error: unknown): void {
  request.log.warn({ code: errorCode(error), providerId }, 'An identity provider could not be used')
}

/** The enabled providers of every company that proved to own a domain. */
async function providersOf(deps: Deps, domain: string) {
  return withSsoDomain(deps.authDb, domain, (tx) =>
    tx
      .select({
        companyId: authCompany.id,
        companyName: authCompany.name,
        providerId: ssoProvider.id,
        name: ssoProvider.name,
        kind: ssoProvider.kind,
      })
      .from(ssoDomain)
      .innerJoin(ssoProvider, eq(ssoProvider.id, ssoDomain.providerId))
      .innerJoin(authCompany, eq(authCompany.id, ssoProvider.companyId))
      .where(and(eq(ssoDomain.domain, domain), isNotNull(ssoDomain.verifiedAt), eq(ssoProvider.enabled, true)))
      .orderBy(asc(authCompany.name), asc(ssoProvider.name), asc(ssoProvider.id)),
  )
}
