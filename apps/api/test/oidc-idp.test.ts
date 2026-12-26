import { createHash } from 'node:crypto'
import * as client from 'openid-client'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { startOidcIdp } from './support/oidc-idp.ts'

const REDIRECT_URI = 'https://reimbear.example/api/sso/oidc/callback'

let idp: Awaited<ReturnType<typeof startOidcIdp>>

beforeAll(async () => {
  idp = await startOidcIdp()
})

beforeEach(() => {
  for (const knob of Object.keys(idp.knobs)) delete idp.knobs[knob as keyof typeof idp.knobs]
})

afterAll(async () => {
  await idp.stop()
})

const discover = () =>
  client.discovery(
    new URL(idp.issuer),
    idp.clientId,
    idp.clientSecret,
    client.ClientSecretPost(idp.clientSecret),
    // The provider answers over plain HTTP. Without the second check, the library leaves the signature unread.
    { execute: [client.allowInsecureRequests, client.enableNonRepudiationChecks] },
  )

/** Signs in as the product will. `codeVerifier` replaces the one that the start announced. */
async function signIn(codeVerifier?: string) {
  const config = await discover()
  const [verifier, state, nonce] = [client.randomPKCECodeVerifier(), client.randomState(), client.randomNonce()]
  const start = client.buildAuthorizationUrl(config, {
    redirect_uri: REDIRECT_URI,
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  })
  const callback = new URL(await idp.authorize(start.href))
  const tokens = await client.authorizationCodeGrant(config, callback, {
    pkceCodeVerifier: codeVerifier ?? verifier,
    expectedState: state,
    expectedNonce: nonce,
    idTokenExpected: true,
  })
  return { config, tokens, claims: tokens.claims() }
}

test('openid-client signs in through the fake provider', async () => {
  expect((await signIn()).claims).toMatchObject({ email: 'new@acme.test', email_verified: true })
})

test('the user-info endpoint gives an address that the ID token leaves out', async () => {
  Object.assign(idp.knobs, { email: null, userInfoEmail: 'new@acme.test' })
  const { config, tokens, claims } = await signIn()
  expect(claims).not.toHaveProperty('email')
  const userInfo = await client.fetchUserInfo(config, tokens.access_token, claims?.sub ?? '')
  expect(userInfo.email).toBe('new@acme.test')
})

test('the code exchange refuses another PKCE verifier', async () => {
  await expect(signIn(client.randomPKCECodeVerifier())).rejects.toMatchObject({ error: 'invalid_grant' })
})

test('a start without a PKCE challenge is refused', async () => {
  const start = client.buildAuthorizationUrl(await discover(), { redirect_uri: REDIRECT_URI, scope: 'openid' })
  await expect(idp.authorize(start.href)).rejects.toThrow('code_challenge')
})

test('a start without the scope openid is refused', async () => {
  const start = client.buildAuthorizationUrl(await discover(), {
    redirect_uri: REDIRECT_URI,
    code_challenge: await client.calculatePKCECodeChallenge(client.randomPKCECodeVerifier()),
    code_challenge_method: 'S256',
  })
  await expect(idp.authorize(start.href)).rejects.toThrow('scope')
  for (const scope of ['', 'email profile', 'openid2 email']) {
    start.searchParams.set('scope', scope)
    await expect(idp.authorize(start.href), scope).rejects.toThrow('scope')
  }
  start.searchParams.set('scope', 'email openid')
  expect(await idp.authorize(start.href)).toContain('code=')
})

/** Gets a code for a verifier, and returns what a client posts to exchange it. */
async function exchangeOfNewCode(verifier: string): Promise<Record<string, string>> {
  const start = client.buildAuthorizationUrl(await discover(), {
    redirect_uri: REDIRECT_URI,
    scope: 'openid',
    // Not computed by the library, which refuses the empty verifier that one test needs.
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })
  return {
    client_id: idp.clientId,
    client_secret: idp.clientSecret,
    grant_type: 'authorization_code',
    code: new URL(await idp.authorize(start.href)).searchParams.get('code') ?? '',
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  }
}

async function postToken(form: Record<string, string>): Promise<{ status: number; error?: string }> {
  const response = await fetch(`${idp.issuer}/token`, { method: 'POST', body: new URLSearchParams(form) })
  const { error } = (await response.json()) as { error?: string }
  return { status: response.status, ...(error === undefined ? {} : { error }) }
}

test('a code is exchanged once', async () => {
  const form = await exchangeOfNewCode(client.randomPKCECodeVerifier())
  expect(await postToken(form)).toEqual({ status: 200 })
  expect(await postToken(form)).toEqual({ status: 400, error: 'invalid_grant' })
})

test('a code is not exchanged without its PKCE verifier', async () => {
  // The challenge of an empty verifier would match a verifier that is missing.
  for (const verifier of [client.randomPKCECodeVerifier(), '']) {
    const { code_verifier: _, ...form } = await exchangeOfNewCode(verifier)
    expect(await postToken(form)).toEqual({ status: 400, error: 'invalid_grant' })
  }
})

test('the token endpoint knows no grant but the authorization code', async () => {
  const { grant_type: _, ...form } = await exchangeOfNewCode(client.randomPKCECodeVerifier())
  const refused = { status: 400, error: 'unsupported_grant_type' }
  expect(await postToken(form)).toEqual(refused)
  for (const grant of ['', 'refresh_token', 'client_credentials']) {
    expect(await postToken({ ...form, grant_type: grant })).toEqual(refused)
  }
})

test.each([
  ['an ID token signed by another key', { signWith: 'other' }],
  ['an ID token that is not signed', { signWith: 'none' }],
  ['an ID token for another audience', { audience: 'another-client' }],
  ['an ID token from another issuer', { tokenIssuer: 'https://evil.test' }],
  ['another nonce', { nonce: 'other' }],
  ['an expired ID token', { expiresAt: Math.floor(Date.now() / 1000) - 3600 }],
  ['a state that is not ours', { returnedState: 'forged' }],
  ['an issuer parameter that differs', { returnedIssuer: 'https://evil.test' }],
  ['a discovery document of another issuer', { discoveryIssuer: 'https://evil.test' }],
] as const)('openid-client refuses %s', async (_name, knobs) => {
  Object.assign(idp.knobs, knobs)
  await expect(signIn()).rejects.toThrow()
})
