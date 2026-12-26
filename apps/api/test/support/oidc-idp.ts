import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from 'jose'

/** What the provider answers in place of a valid value. Each is read when the answer is made. */
export type OidcKnobs = {
  /** The claims `aud`, `iss`, `nonce` and `exp` (in seconds) of the ID token. */
  audience?: string
  tokenIssuer?: string
  nonce?: string
  expiresAt?: number
  /** `other` signs with a key that the provider does not publish, `none` does not sign. */
  signWith?: 'own' | 'other' | 'none'
  /** The claim `email` of the ID token, `new@acme.test` when not set. With `null` the token has none. */
  email?: string | null
  emailVerified?: boolean | 'false'
  /** Puts `email_verified` in the ID token alone, wherever the address is. When not set, it is beside the address. */
  emailVerifiedInTokenOnly?: boolean
  /** The address that the user-info endpoint gives. When not set, it gives none. */
  userInfoEmail?: string
  /** Without it, each address has a subject of its own. */
  subject?: string
  discoveryIssuer?: string
  /** The parameters `state` and `iss` of the callback. */
  returnedState?: string
  returnedIssuer?: string
}

const CLIENT_ID = 'client-1'
const CLIENT_SECRET = 'test-oidc-client-secret'

type Grant = { redirectUri: string; challenge: string; nonce: string | null }

/**
 * Starts an OpenID Connect provider on this machine, with one client and no sign-in page: `authorize` stands for a
 * person who opens the address and signs in.
 */
export async function startOidcIdp(): Promise<{
  issuer: string
  clientId: 'client-1'
  clientSecret: 'test-oidc-client-secret'
  knobs: OidcKnobs
  /** Returns the address that the provider would send the browser back to. */
  authorize(startUrl: string): Promise<string>
  stop(): Promise<void>
}> {
  const knobs: OidcKnobs = {}
  const [ownKey, otherKey] = await Promise.all([generateKeyPair('RS256'), generateKeyPair('RS256')])
  const publicKey = { ...(await exportJWK(ownKey.publicKey)), kid: 'own', alg: 'RS256', use: 'sig' }
  const grants = new Map<string, Grant>()
  const accessTokens = new Set<string>()

  const server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      response.writeHead(500).end(String(error))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, body: object) => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    switch (`${request.method} ${request.url}`) {
      case 'GET /.well-known/openid-configuration':
        return send(200, {
          issuer: knobs.discoveryIssuer ?? issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          userinfo_endpoint: `${issuer}/userinfo`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
          code_challenge_methods_supported: ['S256'],
          authorization_response_iss_parameter_supported: true,
        })
      case 'GET /jwks':
        return send(200, { keys: [publicKey] })
      case 'POST /token': {
        const form = new URLSearchParams(await text(request))
        if (form.get('client_id') !== CLIENT_ID || form.get('client_secret') !== CLIENT_SECRET) {
          return send(401, { error: 'invalid_client' })
        }
        if (form.get('grant_type') !== 'authorization_code') return send(400, { error: 'unsupported_grant_type' })
        const code = form.get('code') ?? ''
        const grant = grants.get(code)
        grants.delete(code)
        const verifier = form.get('code_verifier')
        const challenge = verifier && createHash('sha256').update(verifier).digest('base64url')
        if (!challenge || grant?.challenge !== challenge || grant.redirectUri !== form.get('redirect_uri')) {
          return send(400, { error: 'invalid_grant' })
        }
        const accessToken = randomBytes(32).toString('base64url')
        accessTokens.add(accessToken)
        return send(200, {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: 300,
          id_token: await idToken(grant.nonce),
        })
      }
      case 'GET /userinfo': {
        if (!accessTokens.has((request.headers.authorization ?? '').replace(/^Bearer /i, ''))) {
          return send(401, { error: 'invalid_token' })
        }
        const email = knobs.userInfoEmail
        return send(200, {
          sub: subject(),
          ...(email === undefined ? {} : { email, ...(knobs.emailVerifiedInTokenOnly ? {} : verifiedClaim()) }),
        })
      }
      default:
        return send(404, { error: 'not_found' })
    }
  }

  const emailInToken = () => (knobs.email === undefined ? 'new@acme.test' : knobs.email)
  const subject = () => knobs.subject ?? `person:${emailInToken() ?? knobs.userInfoEmail ?? 'without-address'}`
  const verifiedClaim = () => ({ email_verified: knobs.emailVerified ?? true })

  function idToken(nonce: string | null): Promise<string> | string {
    const now = Math.floor(Date.now() / 1000)
    const email = emailInToken()
    const claims = {
      iss: knobs.tokenIssuer ?? issuer,
      aud: knobs.audience ?? CLIENT_ID,
      sub: subject(),
      iat: now,
      exp: knobs.expiresAt ?? now + 300,
      name: 'New Person',
      ...(email === null ? {} : { email }),
      ...(email === null && !knobs.emailVerifiedInTokenOnly ? {} : verifiedClaim()),
      ...((knobs.nonce ?? nonce) === null ? {} : { nonce: knobs.nonce ?? nonce }),
    }
    if (knobs.signWith === 'none') return new UnsecuredJWT(claims).encode()
    const { privateKey } = knobs.signWith === 'other' ? otherKey : ownKey
    return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: publicKey.kid }).sign(privateKey)
  }

  return {
    issuer,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    knobs,
    async authorize(startUrl) {
      const start = new URL(startUrl)
      const parameter = (name: string, expected?: string): string => {
        const value = start.searchParams.get(name)
        if (!value || (expected !== undefined && value !== expected)) {
          throw new Error(`The start of the sign-in has no valid ${name}`)
        }
        return value
      }
      if (start.origin + start.pathname !== `${issuer}/authorize`) throw new Error('Not the address of this provider')
      parameter('client_id', CLIENT_ID)
      parameter('response_type', 'code')
      if (!parameter('scope').split(' ').includes('openid')) throw new Error('The scope of the sign-in lacks openid')
      const challenge = parameter('code_challenge')
      parameter('code_challenge_method', 'S256')
      const redirectUri = parameter('redirect_uri')

      const code = randomBytes(16).toString('base64url')
      grants.set(code, { redirectUri, challenge, nonce: start.searchParams.get('nonce') })
      const callback = new URL(redirectUri)
      callback.searchParams.set('code', code)
      const state = knobs.returnedState ?? start.searchParams.get('state')
      if (state !== null) callback.searchParams.set('state', state)
      callback.searchParams.set('iss', knobs.returnedIssuer ?? issuer)
      return callback.href
    },
    async stop() {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
}
