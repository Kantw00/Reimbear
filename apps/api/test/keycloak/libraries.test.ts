import { SAML } from '@node-saml/node-saml'
import * as client from 'openid-client'
import { expect, inject, test } from 'vitest'
import { createKeycloakUser, registerSamlClient, samlSettingsOf, signInAtKeycloak } from '../support/keycloak.ts'
import { libraryOptions } from '../support/saml-idp.ts'
import { valid } from '../valid-env.ts'

const COMPANY = '01900000-0000-7000-8000-000000000001'
const PROVIDER = '01900000-0000-7000-8000-000000000002'
const REQUEST_ID = '_request-of-the-library-test'

test('openid-client signs in through Keycloak with PKCE, state and nonce', async () => {
  const keycloak = inject('keycloak')
  const config = await client.discovery(
    new URL(keycloak.issuer),
    keycloak.clientId,
    keycloak.clientSecret,
    client.ClientSecretPost(keycloak.clientSecret),
    { execute: [client.allowInsecureRequests, client.enableNonRepudiationChecks] },
  )
  const [verifier, state, nonce] = [client.randomPKCECodeVerifier(), client.randomState(), client.randomNonce()]
  const start = client.buildAuthorizationUrl(config, {
    redirect_uri: `${valid.PUBLIC_URL}/api/sso/${COMPANY}/${PROVIDER}/oidc/callback`,
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  })
  const answer = await signInAtKeycloak(start.href)
  if (answer.kind !== 'redirect') throw new Error('Keycloak did not redirect')
  const tokens = await client.authorizationCodeGrant(config, new URL(answer.location), {
    pkceCodeVerifier: verifier,
    expectedState: state,
    expectedNonce: nonce,
    idTokenExpected: true,
  })
  expect(tokens.claims()).toMatchObject({ email: 'new@acme.test', email_verified: true })
})

test('node-saml accepts a Keycloak response made for its own request, once', async () => {
  const keycloak = inject('keycloak')
  const base = `${valid.PUBLIC_URL}/api/sso/${COMPANY}/${PROVIDER}/saml`
  await registerSamlClient(keycloak, { entityId: `${base}/metadata`, acsUrl: `${base}/acs` })
  const saml = new SAML(libraryOptions(await samlSettingsOf(keycloak), base, REQUEST_ID))
  const answer = await signInAtKeycloak(await saml.getAuthorizeUrlAsync('', undefined, {}))
  if (answer.kind !== 'form') throw new Error('Keycloak did not post a form')
  const posted = { SAMLResponse: answer.fields.SAMLResponse ?? '' }
  expect(answer.action).toBe(`${base}/acs`)
  const { profile } = await saml.validatePostResponseAsync(posted)
  expect(profile).toMatchObject({ nameID: 'new@acme.test', inResponseTo: REQUEST_ID })
  // The attributes that the product reads the address and the name from.
  expect(profile).toMatchObject({ email: 'new@acme.test', givenName: 'New', surname: 'Person' })
  await expect(saml.validatePostResponseAsync(posted)).rejects.toThrow()
})

test('a person added to Keycloak signs in under their own address', async () => {
  const keycloak = inject('keycloak')
  const base = `${valid.PUBLIC_URL}/api/sso/${PROVIDER}/${COMPANY}/saml`
  const person = {
    email: 'second@acme.test',
    firstName: 'Second',
    lastName: 'Person',
    password: 'second-test-password',
  }
  await createKeycloakUser(keycloak, person)
  await registerSamlClient(keycloak, { entityId: `${base}/metadata`, acsUrl: `${base}/acs` })
  const saml = new SAML(libraryOptions(await samlSettingsOf(keycloak), base, REQUEST_ID))
  const answer = await signInAtKeycloak(await saml.getAuthorizeUrlAsync('', undefined, {}), person)
  if (answer.kind !== 'form') throw new Error('Keycloak did not post a form')
  const { profile } = await saml.validatePostResponseAsync({ SAMLResponse: answer.fields.SAMLResponse ?? '' })
  expect(profile?.nameID).toBe('second@acme.test')
})

test('a wrong password is reported as such', async () => {
  const keycloak = inject('keycloak')
  const start = new URL(`${keycloak.issuer}/protocol/openid-connect/auth`)
  start.search = new URLSearchParams({
    client_id: keycloak.clientId,
    response_type: 'code',
    redirect_uri: `${valid.PUBLIC_URL}/api/sso/callback`,
    code_challenge: await client.calculatePKCECodeChallenge(client.randomPKCECodeVerifier()),
    code_challenge_method: 'S256',
  }).toString()
  const signIn = signInAtKeycloak(start.href, { ...keycloak.user, password: 'wrong-password' })
  await expect(signIn).rejects.toThrow('refused the address or the password')
})
