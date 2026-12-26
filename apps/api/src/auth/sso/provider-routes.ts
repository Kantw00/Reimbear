import { randomBytes, randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Configuration } from 'openid-client'
import { authCompany, ssoDomain, ssoIdentity, ssoProvider } from '../../db/auth-schema.ts'
import type { Tx } from '../../db/client.ts'
import { lockCompany, withCompany } from '../../db/with-company.ts'
import type { Deps } from '../../deps.ts'
import { errorCode } from '../../error-code.ts'
import { ApiError, refusal, sqlstateOf } from '../../errors.ts'
import { uuid } from '../../id-schema.ts'
import { raiseAlert } from '../../security/alerts.ts'
import { normalizeDomain } from '../email-address.ts'
import type { Member } from '../guard.ts'
import { parseName } from '../names.ts'
import { SETTINGS } from '../person-limits.ts'
import { stillAllowed } from '../still-allowed.ts'
import { sameSecret } from '../tokens.ts'
import {
  discoverOidc,
  isMultiTenantIssuer,
  isMultiTenantIssuerError,
  isPrivateAddressError,
  isSecretAccepted,
} from './oidc.ts'
import { countOutbound } from './outbound-limit.ts'
import {
  certificatesOf,
  loadProvider,
  type ProviderRow,
  parseCertificate,
  peopleWithNoOtherWay,
  providerUrls,
  type SigningCertificate,
  sealClientSecret,
  stopProvider,
} from './providers.ts'

const MAX_PROVIDERS = 5
const MAX_CERTIFICATES = 3

type Common = { name: string; autoProvision?: boolean }

type SamlSettings = {
  idpEntityId: string
  ssoUrl: string
  requireSigned?: 'assertion' | 'response' | 'both'
  emailAttribute?: string | null
  nameAttribute?: string | null
}

type OidcSettings = { issuer: string; clientId: string; clientSecret: string; emailClaim?: string | null }

type NewSaml = Common & SamlSettings & { kind: 'saml'; certificates: string[] }
type NewOidc = Common & OidcSettings & { kind: 'oidc' }

type Change = Partial<Common & SamlSettings & OidcSettings> & { enabled?: boolean }

const SAML_FIELDS = ['idpEntityId', 'ssoUrl', 'requireSigned', 'emailAttribute', 'nameAttribute'] as const
const OIDC_FIELDS = ['issuer', 'clientId', 'clientSecret', 'emailClaim'] as const

// ---------------------------------------------------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------------------------------------------------

const closed = (properties: object, required: readonly string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
})

const answer = (description: string, properties: object) => ({
  description,
  type: 'object',
  required: Object.keys(properties).filter((name) => name !== 'saml' && name !== 'oidc'),
  properties,
})

const text = { type: 'string' }
const flag = { type: 'boolean' }
const optionalText = { type: ['string', 'null'] }
const time = { type: 'string', format: 'date-time' }

/** One line with no space at either end: what is copied from a provider is compared letter by letter. */
const COPIED = '^[^\\s\\p{Cc}\\p{Cs}](?:[^\\p{Cc}\\p{Cs}]*[^\\s\\p{Cc}\\p{Cs}])?$'
const copied = (maxLength: number, type: string | string[] = 'string') => ({ type, maxLength, pattern: COPIED })
const attribute = copied(200, ['string', 'null'])

const signedParts = { type: 'string', enum: ['assertion', 'response', 'both'] }
const certificateText = { type: 'string', maxLength: 20_000 }

const commonInput = { name: text, autoProvision: flag }
const samlInput = {
  idpEntityId: copied(1024),
  ssoUrl: copied(2048),
  requireSigned: signedParts,
  emailAttribute: attribute,
  nameAttribute: attribute,
} satisfies Record<(typeof SAML_FIELDS)[number], object>
const oidcInput = {
  issuer: copied(2048),
  clientId: copied(1024),
  clientSecret: copied(4096),
  emailClaim: attribute,
} satisfies Record<(typeof OIDC_FIELDS)[number], object>

const newProvider = {
  oneOf: [
    closed(
      {
        kind: { const: 'saml' },
        ...commonInput,
        ...samlInput,
        certificates: { type: 'array', minItems: 1, maxItems: MAX_CERTIFICATES, items: certificateText },
      },
      ['kind', 'name', 'idpEntityId', 'ssoUrl', 'certificates'],
    ),
    closed({ kind: { const: 'oidc' }, ...commonInput, ...oidcInput }, [
      'kind',
      'name',
      'issuer',
      'clientId',
      'clientSecret',
    ]),
  ],
}

const certificateAnswer = { id: text, subject: text, expiresAt: time }
const recordAnswer = answer('The TXT record that proves that the company owns the domain', { name: text, value: text })
const providerAnswer = {
  id: uuid,
  kind: { type: 'string', enum: ['saml', 'oidc'] },
  name: text,
  enabled: flag,
  autoProvision: flag,
  tested: flag,
  testedAt: { type: ['string', 'null'], format: 'date-time' },
  // How many members have no other way to sign in.
  onlyWayFor: { type: 'integer' },
  domains: {
    type: 'array',
    items: answer('A domain of the provider', { id: uuid, domain: text, verified: flag, record: recordAnswer }),
  },
  saml: answer('What a SAML provider has', {
    idpEntityId: text,
    ssoUrl: text,
    certificates: { type: 'array', items: answer('A certificate that the provider signs with', certificateAnswer) },
    requireSigned: signedParts,
    emailAttribute: optionalText,
    nameAttribute: optionalText,
    entityId: text,
    acsUrl: text,
    metadataUrl: text,
  }),
  oidc: answer('What an OpenID Connect provider has', {
    issuer: text,
    clientId: text,
    emailClaim: optionalText,
    redirectUri: text,
  }),
}

const nothing = (description: string) => ({ description, type: 'null' })
const paramsOf = (others: object = {}) => {
  const properties = { id: uuid, ...others }
  return closed(properties, Object.keys(properties))
}

const NOT_FOUND = { 404: refusal('NOT_FOUND') }
const SSO_IS_REQUIRED = { 409: refusal('SSO_IS_REQUIRED') }
const OUTBOUND_REFUSALS = [
  'SSO_URL_INVALID',
  'OIDC_DISCOVERY_FAILED',
  'OIDC_MULTI_TENANT_ISSUER',
  'SSO_PRIVATE_ADDRESS',
] as const

const access = { access: 'settings.manage', personLimit: SETTINGS } as const

// ---------------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------------

type OfProvider = { Params: { id: string } }

/** Adds the routes with which a company sets up its identity providers. */
export async function providerRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { authDb } = deps

  app.get(
    '/api/sso/providers',
    {
      config: access,
      schema: {
        summary: 'Lists the identity providers of the company',
        response: {
          200: answer('The providers, from the oldest to the latest', {
            providers: { type: 'array', items: answer('An identity provider', providerAnswer) },
          }),
        },
      },
    },
    async (request) => {
      const providers = await withCompany(authDb, memberOf(request).companyId, async (tx) =>
        describe(
          tx,
          deps,
          await tx.select().from(ssoProvider).orderBy(asc(ssoProvider.createdAt), asc(ssoProvider.id)),
        ),
      )
      return { providers }
    },
  )

  app.post<{ Body: NewSaml | NewOidc }>(
    '/api/sso/providers',
    {
      config: access,
      schema: {
        summary: 'Adds an identity provider',
        body: newProvider,
        response: {
          201: answer('The new provider, which was not tested yet', providerAnswer),
          409: refusal('TOO_MANY_PROVIDERS'),
          422: refusal('CERTIFICATE_INVALID', ...OUTBOUND_REFUSALS),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request, reply) => {
      const { body } = request
      const { companyId, userId } = memberOf(request)
      const common = {
        id: randomUUID(),
        companyId,
        kind: body.kind,
        name: nameFrom(body.name),
        autoProvision: body.autoProvision ?? true,
        createdBy: userId,
      }
      const saml = body.kind === 'saml' ? samlColumns(deps, body) : {}
      if (body.kind === 'oidc') await reachProvider(deps, request, body)

      const created = await changeSso(deps, request, async (tx) => {
        if ((await tx.$count(ssoProvider)) >= MAX_PROVIDERS) throw new ApiError(409, 'TOO_MANY_PROVIDERS')
        const oidc =
          body.kind === 'oidc'
            ? {
                oidcIssuer: body.issuer,
                oidcClientId: body.clientId,
                oidcClientSecretEncrypted: await sealClientSecret(tx, deps, common, body.clientSecret),
                oidcEmailClaim: body.emailClaim ?? null,
              }
            : {}
        const [provider] = await tx
          .insert(ssoProvider)
          .values({ ...common, ...saml, ...oidc })
          .returning()
        if (!provider) throw new Error('The provider was not written')
        await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
        await recordChange(tx, deps, request, 'sso.provider-created', provider.id)
        return describeOne(tx, deps, provider)
      })
      return reply.code(201).send(created)
    },
  )

  app.patch<OfProvider & { Body: Change }>(
    '/api/sso/providers/:id',
    {
      config: access,
      schema: {
        summary: 'Changes an identity provider',
        params: paramsOf(),
        body: closed({ ...commonInput, enabled: flag, ...samlInput, ...oidcInput }),
        response: {
          200: answer('The provider after the change', providerAnswer),
          ...NOT_FOUND,
          409: refusal('PROVIDER_HAS_IDENTITIES', 'SSO_IS_REQUIRED'),
          422: refusal(...OUTBOUND_REFUSALS, 'OIDC_SECRET_REFUSED', 'CLIENT_SECRET_REQUIRED'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => changeProvider(deps, request, request.params.id, request.body),
  )

  app.delete<OfProvider>(
    '/api/sso/providers/:id',
    {
      config: access,
      schema: {
        summary: 'Deletes an identity provider, and ends the sessions that it opened',
        params: paramsOf(),
        response: { 204: nothing('The provider is deleted'), ...NOT_FOUND, ...SSO_IS_REQUIRED },
      },
    },
    async (request, reply) => {
      const { companyId } = memberOf(request)
      await changeSso(deps, request, async (tx) => {
        const provider = await holdProvider(tx, request.params.id)
        const { id } = provider
        if (provider.enabled) await tellWhoIsShutOut(tx, deps, provider)
        await stopProvider(tx, id)
        await tx.delete(ssoProvider).where(eq(ssoProvider.id, id))
        await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
        await recordChange(tx, deps, request, 'sso.provider-deleted', id)
      })
      return reply.code(204).send()
    },
  )

  app.post<OfProvider & { Body: { certificate: string } }>(
    '/api/sso/providers/:id/certificates',
    {
      config: access,
      schema: {
        summary: 'Adds a certificate beside those that the provider signs with',
        params: paramsOf(),
        body: closed({ certificate: certificateText }, ['certificate']),
        response: {
          201: answer('The new certificate', certificateAnswer),
          ...NOT_FOUND,
          409: refusal('TOO_MANY_CERTIFICATES', 'CERTIFICATE_EXISTS'),
          422: refusal('CERTIFICATE_INVALID'),
        },
      },
    },
    async (request, reply) => {
      const added = certificateFrom(request.body.certificate)
      await changeCertificates(deps, request, request.params.id, 'sso.certificate-added', added.id, (present) => {
        if (present.some(({ id }) => id === added.id)) throw new ApiError(409, 'CERTIFICATE_EXISTS')
        if (present.length >= MAX_CERTIFICATES) throw new ApiError(409, 'TOO_MANY_CERTIFICATES')
        return [...present, added]
      })
      return reply.code(201).send(shownCertificate(added))
    },
  )

  app.delete<{ Params: { id: string; certificateId: string } }>(
    '/api/sso/providers/:id/certificates/:certificateId',
    {
      config: access,
      schema: {
        summary: 'Removes a certificate that the provider no longer signs with',
        params: paramsOf({ certificateId: { type: 'string', pattern: '^[0-9a-f]{64}$' } }),
        response: {
          204: nothing('The certificate is removed'),
          ...NOT_FOUND,
          409: refusal('LAST_CERTIFICATE'),
        },
      },
    },
    async (request, reply) => {
      const { id: providerId, certificateId } = request.params
      await changeCertificates(deps, request, providerId, 'sso.certificate-removed', certificateId, (present) => {
        const kept = present.filter(({ id }) => id !== certificateId)
        if (kept.length === present.length) throw new ApiError(404, 'NOT_FOUND')
        if (kept.length === 0) throw new ApiError(409, 'LAST_CERTIFICATE')
        return kept
      })
      return reply.code(204).send()
    },
  )

  app.post<OfProvider & { Body: { domain: string } }>(
    '/api/sso/providers/:id/domains',
    {
      config: access,
      schema: {
        summary: 'Adds a domain whose people may sign in with the provider, once it is verified',
        params: paramsOf(),
        body: closed({ domain: text }, ['domain']),
        response: {
          201: answer('The domain, and the record to publish', { id: uuid, domain: text, record: recordAnswer }),
          ...NOT_FOUND,
          422: refusal('DOMAIN_INVALID'),
        },
      },
    },
    async (request, reply) => {
      const domain = normalizeDomain(request.body.domain)
      if (domain === null) throw new ApiError(422, 'DOMAIN_INVALID')
      const added = await addDomain(deps, request, request.params.id, domain)
      return reply.code(201).send({ id: added.id, domain, record: recordOf(added) })
    },
  )

  app.delete<{ Params: { id: string; domainId: string } }>(
    '/api/sso/providers/:id/domains/:domainId',
    {
      config: access,
      schema: {
        summary: 'Removes a domain, and ends the sessions of the provider if the domain was verified',
        params: paramsOf({ domainId: uuid }),
        response: { 204: nothing('The domain is removed'), ...NOT_FOUND, ...SSO_IS_REQUIRED },
      },
    },
    async (request, reply) => {
      const { companyId } = memberOf(request)
      const { id, domainId } = request.params
      await changeSso(deps, request, async (tx) => {
        const provider = await holdProvider(tx, id)
        const [removed] = await tx
          .delete(ssoDomain)
          .where(and(eq(ssoDomain.id, domainId), eq(ssoDomain.providerId, provider.id)))
          .returning({ id: ssoDomain.id, verifiedAt: ssoDomain.verifiedAt })
        if (!removed) throw new ApiError(404, 'NOT_FOUND')
        if (removed.verifiedAt) await stopProvider(tx, provider.id)
        await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
        await recordChange(tx, deps, request, 'sso.domain-removed', provider.id, { domainId: removed.id })
      })
      return reply.code(204).send()
    },
  )

  app.post<OfProvider & { Body: { domain: string } }>(
    '/api/sso/providers/:id/verify-domain',
    {
      // Each asks a server of somebody else. A record can take a while to appear, so a person tries several times.
      config: { ...access, rateLimit: { max: 30, windowSeconds: 600, counts: 'all' } },
      schema: {
        summary: 'Looks for the record of a domain in the DNS, which proves that the company owns it',
        params: paramsOf(),
        body: closed({ domain: text }, ['domain']),
        response: {
          200: answer('The domain is verified', { verified: { type: 'boolean', enum: [true] } }),
          ...NOT_FOUND,
          409: refusal('DOMAIN_RECORD_NOT_FOUND'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => {
      await verifyDomain(deps, request, request.params.id, normalizeDomain(request.body.domain))
      return { verified: true }
    },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------------------------------------------------

/** The person who makes the request. The guard found them, because every route here asks for a permission. */
function memberOf(request: FastifyRequest): Member {
  if (!request.member) throw new Error('The route has no member')
  return request.member
}

/**
 * Runs a change of the providers or the domains of a company in one transaction, and sends its emails. The person is
 * checked again there: a provider or the DNS may have made the request wait long after the guard. While the company
 * requires single sign-on, the database refuses, at commit, a change that would leave no provider that works.
 */
async function changeSso<T>(deps: Deps, request: FastifyRequest, change: (tx: Tx) => Promise<T>): Promise<T> {
  const member = memberOf(request)
  let result: T
  try {
    result = await withCompany(deps.authDb, member.companyId, async (tx) => {
      await lockCompany(tx, member.companyId)
      await stillAllowed(tx, member, access.access)
      return change(tx)
    })
  } catch (error) {
    if (sqlstateOf(error) === 'RB003') throw new ApiError(409, 'SSO_IS_REQUIRED')
    throw error
  }
  deps.outbox.dispatchSoon()
  return result
}

/** Tells the people whom this provider alone let in how they get a password, now that it stops. */
async function tellWhoIsShutOut(tx: Tx, deps: Deps, provider: ProviderRow): Promise<void> {
  const people = await peopleWithNoOtherWay(tx, provider)
  if (people.length === 0) return
  const [company] = await tx
    .select({ name: authCompany.name })
    .from(authCompany)
    .where(eq(authCompany.id, provider.companyId))
  if (!company) throw new Error('The company of the provider was not found')
  const data = { companyName: company.name, link: `${deps.config.publicUrl.origin}/password/forgot` }
  for (const person of people) await deps.outbox.queueEmail(tx, { ...person, template: 'sso-stopped', data })
}

/** Reads a provider for a change of it. Sign-ins that are finishing there end first, and others wait. */
async function holdProvider(tx: Tx, providerId: string): Promise<ProviderRow> {
  const [provider] = await tx.select().from(ssoProvider).where(eq(ssoProvider.id, providerId)).for('update')
  if (!provider) throw new ApiError(404, 'NOT_FOUND')
  return provider
}

/** Records what was done to a provider, as the last statement of the transaction. */
async function recordChange(
  tx: Tx,
  deps: Deps,
  request: FastifyRequest,
  action: string,
  providerId: string,
  data: Record<string, string> = {},
): Promise<void> {
  const { companyId, userId } = memberOf(request)
  await deps.audit.recordEvent(tx, { companyId, actorId: userId, action, targetId: providerId, data })
}

function nameFrom(value: string): string {
  const name = parseName(value)
  if (name === null) throw new ApiError(400, 'INVALID_REQUEST')
  return name
}

function certificateFrom(value: string): SigningCertificate {
  const certificate = parseCertificate(value)
  if (!certificate) throw new ApiError(422, 'CERTIFICATE_INVALID')
  return certificate
}

/** The address to which browsers are sent to sign in, in its usual form. */
function ssoUrlFrom(deps: Deps, value: string): string {
  const url = URL.parse(value)
  if (!url || (url.protocol !== 'https:' && !deps.config.ssoPrivateOrigins.includes(url.origin))) {
    throw new ApiError(422, 'SSO_URL_INVALID')
  }
  return url.href
}

function samlColumns(deps: Deps, body: NewSaml) {
  const certificates = new Map(body.certificates.map(certificateFrom).map(({ id, pem }) => [id, pem]))
  return {
    samlIdpEntityId: body.idpEntityId,
    samlSsoUrl: ssoUrlFrom(deps, body.ssoUrl),
    samlCertificates: [...certificates.values()],
    samlRequireSigned: body.requireSigned ?? ('assertion' as const),
    samlEmailAttribute: body.emailAttribute ?? null,
    samlNameAttribute: body.nameAttribute ?? null,
  }
}

/** Reads the configuration of an OpenID Connect provider from the provider itself, or refuses its settings. */
async function reachProvider(
  deps: Deps,
  request: FastifyRequest,
  settings: { issuer: string; clientId: string; clientSecret: string },
): Promise<Configuration> {
  const { companyId } = memberOf(request)
  const { issuer, clientId, clientSecret } = settings
  if (isMultiTenantIssuer(issuer)) throw new ApiError(422, 'OIDC_MULTI_TENANT_ISSUER')
  await countOutbound(deps, companyId)
  return askProvider(request, () => discoverOidc(deps, { companyId, issuer, clientId, clientSecret }))
}

/** Asks a provider something. One that gives no usable answer is a refusal, and the log says which error it was. */
async function askProvider<T>(request: FastifyRequest, ask: () => Promise<T>): Promise<T> {
  try {
    return await ask()
  } catch (error) {
    request.log.warn({ code: errorCode(error) }, 'An identity provider could not be used')
    if (isMultiTenantIssuerError(error)) throw new ApiError(422, 'OIDC_MULTI_TENANT_ISSUER')
    throw new ApiError(422, isPrivateAddressError(error) ? 'SSO_PRIVATE_ADDRESS' : 'OIDC_DISCOVERY_FAILED')
  }
}

/** Two ways to write one address are one issuer, as for the library that compares them. */
function isSameIssuer(a: string | null, b: string): boolean {
  return a === b || (a !== null && URL.parse(a)?.href === URL.parse(b)?.href)
}

/**
 * The settings of the exchange with a provider after a change of some of them. A provider that changes any of these
 * must be tested again. `null` clears an attribute, and what the change does not name stays.
 */
function exchangeAfter(deps: Deps, provider: ProviderRow, change: Change) {
  const { issuer, ssoUrl, emailAttribute, nameAttribute, emailClaim } = change
  return {
    samlIdpEntityId: change.idpEntityId ?? provider.samlIdpEntityId,
    samlSsoUrl: ssoUrl === undefined ? provider.samlSsoUrl : ssoUrlFrom(deps, ssoUrl),
    samlRequireSigned: change.requireSigned ?? provider.samlRequireSigned,
    samlEmailAttribute: emailAttribute === undefined ? provider.samlEmailAttribute : emailAttribute,
    samlNameAttribute: nameAttribute === undefined ? provider.samlNameAttribute : nameAttribute,
    oidcIssuer: issuer === undefined || isSameIssuer(provider.oidcIssuer, issuer) ? provider.oidcIssuer : issuer,
    oidcClientId: change.clientId ?? provider.oidcClientId,
    oidcEmailClaim: emailClaim === undefined ? provider.oidcEmailClaim : emailClaim,
  }
}

/**
 * Changes what a request names of a provider, and nothing else. The provider is asked before the transaction, so what
 * it was asked about is compared with what the transaction then finds.
 *
 * A client secret goes only to the issuer that it was given for: the one that the request names with it, or else the one
 * that the provider had when the request came, which is `firstIssuer` when the change is made again.
 */
async function changeProvider(
  deps: Deps,
  request: FastifyRequest,
  providerId: string,
  change: Change,
  firstIssuer?: string | null,
): Promise<ProviderAnswer> {
  const { companyId } = memberOf(request)
  const name = change.name === undefined ? undefined : nameFrom(change.name)
  const { clientSecret } = change

  const seen = await withCompany(deps.authDb, companyId, (tx) => loadProvider(tx, providerId))
  if (!seen) throw new ApiError(404, 'NOT_FOUND')
  const othersFields = seen.kind === 'saml' ? OIDC_FIELDS : SAML_FIELDS
  if (othersFields.some((field) => change[field] !== undefined)) throw new ApiError(400, 'INVALID_REQUEST')

  const exchange = exchangeAfter(deps, seen, change)
  const issuerThen = firstIssuer === undefined ? seen.oidcIssuer : firstIssuer
  let secretIssuer = seen.oidcIssuer
  if (clientSecret !== undefined) secretIssuer = change.issuer === undefined ? issuerThen : exchange.oidcIssuer
  if (exchange.oidcIssuer !== secretIssuer) throw new ApiError(422, 'CLIENT_SECRET_REQUIRED')
  if (clientSecret !== undefined) await tryClientSecret(deps, request, seen, exchange, clientSecret)

  const changed = await changeSso(deps, request, async (tx) => {
    const provider = await holdProvider(tx, providerId)
    // What was just tried is not what would be stored.
    if (provider.configVersion !== seen.configVersion) return null

    const isExchangeChanged = Object.entries(exchange).some(
      ([column, value]) => value !== provider[column as keyof typeof exchange],
    )
    const isNamedAnew =
      exchange.samlIdpEntityId !== provider.samlIdpEntityId || exchange.oidcIssuer !== provider.oidcIssuer
    if (isNamedAnew && (await tx.$count(ssoIdentity, eq(ssoIdentity.providerId, providerId))) > 0) {
      throw new ApiError(409, 'PROVIDER_HAS_IDENTITIES')
    }
    const next = {
      name: name ?? provider.name,
      autoProvision: change.autoProvision ?? provider.autoProvision,
      enabled: change.enabled ?? provider.enabled,
    }
    const isSame =
      next.name === provider.name &&
      next.autoProvision === provider.autoProvision &&
      next.enabled === provider.enabled &&
      !isExchangeChanged &&
      clientSecret === undefined
    if (isSame) return describeOne(tx, deps, provider)

    const [updated] = await tx
      .update(ssoProvider)
      .set({
        name: next.name,
        autoProvision: next.autoProvision,
        enabled: next.enabled,
        samlIdpEntityId: exchange.samlIdpEntityId,
        samlSsoUrl: exchange.samlSsoUrl,
        samlRequireSigned: exchange.samlRequireSigned,
        samlEmailAttribute: exchange.samlEmailAttribute,
        samlNameAttribute: exchange.samlNameAttribute,
        oidcIssuer: exchange.oidcIssuer,
        oidcClientId: exchange.oidcClientId,
        oidcEmailClaim: exchange.oidcEmailClaim,
        oidcClientSecretEncrypted:
          clientSecret === undefined
            ? provider.oidcClientSecretEncrypted
            : await sealClientSecret(tx, deps, provider, clientSecret),
        configVersion: provider.configVersion + (isExchangeChanged ? 1 : 0),
        updatedAt: sql`now()`,
      })
      .where(eq(ssoProvider.id, providerId))
      .returning()
    if (!updated) throw new Error('The provider was not changed')
    if (provider.enabled && !updated.enabled) {
      await stopProvider(tx, providerId)
      await tellWhoIsShutOut(tx, deps, updated)
    }
    await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
    await recordChange(tx, deps, request, 'sso.provider-changed', providerId)
    return describeOne(tx, deps, updated)
  })
  // Another administrator changed the provider in between, so the change is made again on what is there now.
  return changed ?? changeProvider(deps, request, providerId, change, issuerThen)
}

/** Tries a new client secret, and the issuer that it is for, before anything is stored: only the provider can judge. */
async function tryClientSecret(
  deps: Deps,
  request: FastifyRequest,
  provider: ProviderRow,
  { oidcIssuer: issuer, oidcClientId: clientId }: { oidcIssuer: string | null; oidcClientId: string | null },
  clientSecret: string,
): Promise<void> {
  if (issuer === null || clientId === null) throw new Error('The provider has no client')
  const config = await reachProvider(deps, request, { issuer, clientId, clientSecret })
  const { redirectUri } = providerUrls(deps, provider)
  if (!(await askProvider(request, () => isSecretAccepted(config, redirectUri)))) {
    throw new ApiError(422, 'OIDC_SECRET_REFUSED')
  }
}

/** Stores the certificates that `change` makes of those that a SAML provider has. The provider stays tested. */
async function changeCertificates(
  deps: Deps,
  request: FastifyRequest,
  providerId: string,
  action: 'sso.certificate-added' | 'sso.certificate-removed',
  certificateId: string,
  change: (present: SigningCertificate[]) => SigningCertificate[],
): Promise<void> {
  const { companyId } = memberOf(request)
  await changeSso(deps, request, async (tx) => {
    const provider = await holdProvider(tx, providerId)
    if (provider.kind !== 'saml') throw new ApiError(404, 'NOT_FOUND')
    const samlCertificates = change(certificatesOf(provider)).map(({ pem }) => pem)
    await tx.update(ssoProvider).set({ samlCertificates, updatedAt: sql`now()` }).where(eq(ssoProvider.id, provider.id))
    await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
    await recordChange(tx, deps, request, action, provider.id, { certificateId })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Domains
// ---------------------------------------------------------------------------------------------------------------------

type DomainRow = typeof ssoDomain.$inferSelect

/** The TXT record that proves that a company owns a domain. */
function recordOf({ domain, challenge }: Pick<DomainRow, 'domain' | 'challenge'>): { name: string; value: string } {
  return { name: `_reimbear-verify.${domain}`, value: `reimbear-verify=${challenge}` }
}

/** Adds a domain to a provider, or returns the one that is there. */
async function addDomain(deps: Deps, request: FastifyRequest, providerId: string, domain: string): Promise<DomainRow> {
  const { companyId } = memberOf(request)
  return changeSso(deps, request, async (tx) => {
    const provider = await holdProvider(tx, providerId)
    // Row-level security leaves the domains of this company.
    const same = await tx.select().from(ssoDomain).where(eq(ssoDomain.domain, domain))
    const present = same.find((row) => row.providerId === provider.id)
    if (present) return present

    const isOwned = same.some(({ verifiedAt }) => verifiedAt !== null)
    const [added] = await tx
      .insert(ssoDomain)
      .values({
        providerId: provider.id,
        companyId,
        domain,
        challenge: randomBytes(16).toString('hex'),
        // The company proved for another of its providers that the domain is its own.
        verifiedAt: isOwned ? sql`now()` : null,
      })
      .returning()
    if (!added) throw new Error('The domain was not written')
    const data = { domainId: added.id }
    if (isOwned) await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
    await recordChange(tx, deps, request, 'sso.domain-added', provider.id, data)
    if (isOwned) await recordChange(tx, deps, request, 'sso.domain-verified', provider.id, data)
    return added
  })
}

/** Verifies a domain of a provider by its record in the DNS, unless it is verified already. */
async function verifyDomain(
  deps: Deps,
  request: FastifyRequest,
  providerId: string,
  domain: string | null,
): Promise<void> {
  const { companyId } = memberOf(request)
  const ofProvider = and(eq(ssoDomain.providerId, providerId), eq(ssoDomain.domain, domain ?? ''))
  const [pending] = await withCompany(deps.authDb, companyId, (tx) => tx.select().from(ssoDomain).where(ofProvider))
  if (!pending) throw new ApiError(404, 'NOT_FOUND')
  if (pending.verifiedAt !== null) return
  if (!(await isPublished(deps, recordOf(pending)))) throw new ApiError(409, 'DOMAIN_RECORD_NOT_FOUND')

  await changeSso(deps, request, async (tx) => {
    const [verified] = await tx
      .update(ssoDomain)
      .set({ verifiedAt: sql`now()`, lastCheckedAt: sql`now()` })
      .where(and(eq(ssoDomain.id, pending.id), isNull(ssoDomain.verifiedAt)))
      .returning({ id: ssoDomain.id })
    if (!verified) {
      // It was verified or removed while the DNS answered.
      if ((await tx.$count(ssoDomain, eq(ssoDomain.id, pending.id))) === 0) throw new ApiError(404, 'NOT_FOUND')
      return
    }
    await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
    await recordChange(tx, deps, request, 'sso.domain-verified', providerId, { domainId: verified.id })
  })
}

/** Tells whether the DNS gives a record. A name that has none and a DNS server that does not answer are the same. */
async function isPublished(deps: Deps, record: { name: string; value: string }): Promise<boolean> {
  const found = await deps.resolveTxt(record.name).catch((): string[][] => [])
  // The DNS cuts a long text into parts.
  return found.some((parts) => sameSecret(parts.join('').trim(), record.value))
}

// ---------------------------------------------------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------------------------------------------------

function shownCertificate({ id, subject, expiresAt }: SigningCertificate) {
  return { id, subject, expiresAt }
}

type ProviderAnswer = Awaited<ReturnType<typeof describe>>[number]

/** What the administrators see of providers: every setting but the client secret. */
async function describe(tx: Tx, deps: Deps, providers: ProviderRow[]) {
  const ids = providers.map(({ id }) => id)
  const domains = await tx
    .select()
    .from(ssoDomain)
    .where(inArray(ssoDomain.providerId, ids))
    .orderBy(asc(ssoDomain.domain))
  const onlyWayFor = new Map<string, number>()
  for (const provider of providers) onlyWayFor.set(provider.id, (await peopleWithNoOtherWay(tx, provider)).length)
  return providers.map((provider) => {
    const { id, kind, name, enabled, autoProvision, configVersion, testedVersion, testedAt } = provider
    const { entityId, acsUrl, metadataUrl, redirectUri } = providerUrls(deps, provider)
    return {
      id,
      kind,
      name,
      enabled,
      autoProvision,
      tested: testedVersion === configVersion,
      testedAt: testedAt?.toISOString() ?? null,
      onlyWayFor: onlyWayFor.get(id) ?? 0,
      domains: domains
        .filter((row) => row.providerId === id)
        .map((row) => ({
          id: row.id,
          domain: row.domain,
          verified: row.verifiedAt !== null,
          record: recordOf(row),
        })),
      ...(kind === 'saml'
        ? {
            saml: {
              idpEntityId: provider.samlIdpEntityId,
              ssoUrl: provider.samlSsoUrl,
              certificates: certificatesOf(provider).map(shownCertificate),
              requireSigned: provider.samlRequireSigned,
              emailAttribute: provider.samlEmailAttribute,
              nameAttribute: provider.samlNameAttribute,
              entityId,
              acsUrl,
              metadataUrl,
            },
          }
        : {
            oidc: {
              issuer: provider.oidcIssuer,
              clientId: provider.oidcClientId,
              emailClaim: provider.oidcEmailClaim,
              redirectUri,
            },
          }),
    }
  })
}

async function describeOne(tx: Tx, deps: Deps, provider: ProviderRow): Promise<ProviderAnswer> {
  const [described] = await describe(tx, deps, [provider])
  if (!described) throw new Error('The provider was not described')
  return described
}
