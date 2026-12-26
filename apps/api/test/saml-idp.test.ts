import { SAML } from '@node-saml/node-saml'
import { expect, test } from 'vitest'
import { createFakeIdp, libraryOptions, requestIdOf, type SamlResponseOptions } from './support/saml-idp.ts'

const BASE = 'https://reimbear.example/api/sso/saml'
const REQUEST = { requestId: '_request', acsUrl: `${BASE}/acs`, audience: `${BASE}/metadata` }

const idp = createFakeIdp()

/** The library as the product sets it up, after it sent the request that `REQUEST` names. */
async function engine(): Promise<SAML> {
  const saml = new SAML(libraryOptions(idp, BASE, REQUEST.requestId))
  await saml.getAuthorizeUrlAsync('', undefined, {})
  return saml
}

async function nameIdRead(response: string): Promise<string | undefined> {
  return (await (await engine()).validatePostResponseAsync({ SAMLResponse: response })).profile?.nameID
}

const nameIdIn = (options?: SamlResponseOptions) => nameIdRead(idp.respond(REQUEST, options))

/** The algorithms that a response names, as they are written in it. */
function algorithmsWrittenIn(response: string) {
  const xml = Buffer.from(response, 'base64').toString()
  const named = (element: string) =>
    Array.from(xml.matchAll(new RegExp(`<ds:${element} Algorithm="([^"]*)"`, 'g')), (match) => match[1])
  return { signature: named('SignatureMethod'), digest: named('DigestMethod') }
}

const SHA256 = {
  signature: ['http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'],
  digest: ['http://www.w3.org/2001/04/xmlenc#sha256'],
}

test('the fake identity provider makes a response that node-saml accepts', async () => {
  expect(await nameIdIn()).toBe('new@acme.test')
})

test('the request id is read from the address that a sign-in starts at', async () => {
  const saml = new SAML(libraryOptions(idp, BASE, '_another'))
  expect(requestIdOf(await saml.getAuthorizeUrlAsync('', undefined, {}))).toBe('_another')
})

// The variants that a stricter or a looser configuration accepts. They show that the fixture is well signed, so a
// refusal elsewhere comes from what the variant changes.
test.each<[string, SamlResponseOptions, string]>([
  ['both signed', { sign: 'both' }, 'new@acme.test'],
  ['another address', { email: 'other@acme.test' }, 'other@acme.test'],
  ['a name id that is not the address', { nameId: 'employee-7' }, 'employee-7'],
  ['expired inside the allowed clock skew', { expiresInSeconds: -60 }, 'new@acme.test'],
])('node-saml accepts a response with %s', async (_name, options, nameId) => {
  expect(await nameIdIn(options)).toBe(nameId)
})

test('node-saml accepts algorithms written with a character reference', async () => {
  const response = idp.respond(REQUEST, { algorithmAsCharacterReference: true })
  expect(algorithmsWrittenIn(response)).toEqual({
    signature: ['http://www.w3.org/2001/04/xmldsig-more#rsa-&#115;ha256'],
    digest: ['http://www.w3.org/2001/04/xmlenc#&#115;ha256'],
  })
  expect(await nameIdRead(response)).toBe('new@acme.test')
})

test('a response signed as a whole is accepted by a library that asks for that signature', async () => {
  const options = { ...libraryOptions(idp, BASE, REQUEST.requestId), wantAssertionsSigned: false }
  const saml = new SAML({ ...options, wantAuthnResponseSigned: true })
  await saml.getAuthorizeUrlAsync('', undefined, {})
  const { profile } = await saml.validatePostResponseAsync({ SAMLResponse: idp.respond(REQUEST, { sign: 'response' }) })
  expect(profile?.nameID).toBe('new@acme.test')
})

test.each<[string, SamlResponseOptions]>([
  ['unsigned', { sign: 'none' }],
  ['signed by another key', { key: 'other' }],
  ['expired', { expiresInSeconds: -180 }],
  ['a forged assertion before the signed one', { tamper: 'forged-assertion-first' }],
  ['a signed assertion moved into Extensions', { tamper: 'signed-assertion-in-extensions' }],
  ['a forged assertion with the id of the signed one', { tamper: 'forged-assertion-same-id' }],
  ['a signed response inside a forged one', { tamper: 'signed-response-inside-forged' }],
  ['an address changed after signing', { tamper: 'address-changed' }],
])('node-saml alone refuses a response that is %s', async (_name, options) => {
  await expect(nameIdIn(options)).rejects.toThrow()
})

test('a comment inside the signed address does not shorten what node-saml reads', async () => {
  const options = { email: 'admin@acme.test.evil.test', tamper: 'comment-in-address' } as const
  expect(Buffer.from(idp.respond(REQUEST, options), 'base64').toString()).toContain(
    'admin@acme.test<!-- comment -->.evil',
  )
  expect(await nameIdIn(options)).toBe('admin@acme.test.evil.test')
})

test('an entity in the address is one that the document declares', () => {
  const xml = Buffer.from(idp.respond(REQUEST, { tamper: 'entity-in-address' }), 'base64').toString()
  expect(xml).toContain('<!ENTITY domain "acme.test">')
  expect(xml).toContain('>new@&domain;<')
})

test('each identity provider has a key of its own', () => {
  expect(createFakeIdp('https://idp.bravo.test').certificate).not.toBe(idp.certificate)
})

// A case fails on the day the library refuses that use of SHA-1 by itself. Our own check of the algorithms can go
// only when both cases fail: until then, it is all that refuses the other use.
test.each<[string, SamlResponseOptions, object]>([
  [
    'signature',
    { signatureAlgorithm: 'sha1' },
    { ...SHA256, signature: ['http://www.w3.org/2000/09/xmldsig#rsa-sha1'] },
  ],
  ['digest', { digestAlgorithm: 'sha1' }, { ...SHA256, digest: ['http://www.w3.org/2000/09/xmldsig#sha1'] }],
])('canary: node-saml alone still accepts SHA-1 in the %s alone', async (_name, options, written) => {
  const response = idp.respond(REQUEST, options)
  expect(algorithmsWrittenIn(response)).toEqual(written)
  expect(await nameIdRead(response)).toBe('new@acme.test')
})
