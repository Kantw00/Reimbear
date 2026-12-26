import type { FastifyInstance } from 'fastify'
import { withCompany } from '../../db/with-company.ts'
import type { Deps } from '../../deps.ts'
import { ApiError, refusal } from '../../errors.ts'
import { completeSso, refusalPages, refuseSso } from './complete.ts'
import { flowOfBrowser } from './flows.ts'
import { loadProvider, type ProviderRow } from './providers.ts'
import { closed, type OfCompany, ofCompany, PUBLIC, page, text } from './routes.ts'
import { SamlRefused, samlMetadata, validateSamlResponse } from './saml.ts'

/** A response in base64, written in a form. The response itself has a lower limit. */
const BODY_LIMIT_BYTES = 524_288

const METADATA_TYPE = 'application/samlmetadata+xml'

/** Adds the routes that a SAML identity provider reaches. */
export async function samlRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<OfCompany>(
    '/api/sso/:companyId/:providerId/saml/metadata',
    {
      config: { access: 'public' },
      schema: {
        summary: 'Describes this service to a SAML provider',
        params: ofCompany,
        response: {
          200: { description: 'The SAML metadata', content: { [METADATA_TYPE]: { schema: text } } },
          404: refusal('NOT_FOUND'),
        },
      },
    },
    async (request, reply) => {
      const provider = await loadSamlProvider(deps, request.params)
      if (!provider) throw new ApiError(404, 'NOT_FOUND')
      return reply.type(METADATA_TYPE).send(samlMetadata(deps, provider))
    },
  )

  // In a plugin of its own, so that no other route reads a form, which any site can send.
  await app.register(async (forms) => {
    forms.removeAllContentTypeParsers()
    forms.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      async (_request: unknown, body: string) => {
        const samlResponse = new URLSearchParams(body).get('SAMLResponse')
        return samlResponse === null ? {} : { SAMLResponse: samlResponse }
      },
    )

    forms.post<OfCompany & { Body: { SAMLResponse: string } }>(
      '/api/sso/:companyId/:providerId/saml/acs',
      {
        config: { ...PUBLIC, crossSite: true },
        bodyLimit: BODY_LIMIT_BYTES,
        errorHandler: refusalPages('SAML_REFUSED'),
        schema: {
          summary: 'Receives the form of a SAML provider, and finishes the sign-in or the test',
          params: ofCompany,
          body: closed({ SAMLResponse: text }, ['SAMLResponse']),
          response: {
            303: {
              description: 'The session is open, or the test is over: go to the page of the address',
              type: 'null',
            },
            400: page('The request or the response is not well formed'),
            403: page('The sign-in is refused. The page leads to the sign-in page, with a code of `SsoRefusal`'),
            429: page('Too many requests'),
          },
        },
      },
      async (request, reply) => {
        const { providerId } = request.params
        const provider = await loadSamlProvider(deps, request.params)
        if (!provider) return refuseSso(reply, 'SAML_REFUSED')
        try {
          const { assertion, inResponseTo } = await validateSamlResponse(deps, provider, request.body.SAMLResponse)
          const flow = await flowOfBrowser(deps, request, { providerId, samlRequestId: inResponseTo })
          if (!flow) throw new SamlRefused('other_browser')
          return await completeSso(deps, reply, { provider, flow, assertion })
        } catch (error) {
          if (!(error instanceof SamlRefused)) throw error
          request.log.warn({ code: error.code, providerId }, 'A SAML response was refused')
          return refuseSso(reply, 'SAML_REFUSED', error.code === 'malformed_xml' ? 400 : 403)
        }
      },
    )
  })
}

/** Reads a SAML provider of a company, enabled or not, or null. */
async function loadSamlProvider(
  deps: Deps,
  { companyId, providerId }: OfCompany['Params'],
): Promise<ProviderRow | null> {
  const provider = await withCompany(deps.authDb, companyId, (tx) => loadProvider(tx, providerId))
  return provider?.kind === 'saml' ? provider : null
}
