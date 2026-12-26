import { SAML } from '@node-saml/node-saml'
import { expect, test } from 'vitest'
import type { ProviderRow } from '../src/auth/sso/providers.ts'
import { samlConfig, validateSamlResponse } from '../src/auth/sso/saml.ts'
import { assertSignatureAlgorithms } from '../src/auth/sso/saml-algorithms.ts'
import { loadConfig } from '../src/config.ts'
import { createDb } from '../src/db/client.ts'
import type { Deps } from '../src/deps.ts'
import { createFakeIdp, type SamlResponseOptions } from './support/saml-idp.ts'
import { valid } from './valid-env.ts'

const idp = createFakeIdp()
// Nothing here reaches the database, and the options depend on no other column.
const deps = { config: loadConfig(valid) } as Deps
const provider = {
  id: '01900000-0000-7000-8000-000000000002',
  companyId: '01900000-0000-7000-8000-000000000001',
  kind: 'saml',
  samlIdpEntityId: idp.entityId,
  samlSsoUrl: idp.ssoUrl,
  samlCertificates: [idp.certificate],
  samlRequireSigned: 'assertion',
} as ProviderRow

test('the options that the library leaves unsafe by default are set', () => {
  expect(new SAML(samlConfig(deps, provider, '_request')).options).toMatchObject({
    validateInResponseTo: 'always',
    rejectReplayedAssertions: true,
    acceptedClockSkewMs: 120_000,
    maxAssertionAgeMs: 600_000,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
  })
})

test('the options name the provider and this service', () => {
  const base = `${valid.PUBLIC_URL}/api/sso/${provider.companyId}/${provider.id}/saml`
  expect(samlConfig(deps, provider, '_request')).toMatchObject({
    callbackUrl: `${base}/acs`,
    issuer: `${base}/metadata`,
    audience: `${base}/metadata`,
    idpCert: [idp.certificate],
    idpIssuer: idp.entityId,
    entryPoint: idp.ssoUrl,
    requestIdExpirationPeriodMs: 600_000,
    disableRequestedAuthnContext: true,
    identifierFormat: null,
  })
})

test.each([
  ['assertion', true, false],
  ['response', false, true],
  ['both', true, true],
  [null, true, true],
] as const)('a provider set to sign %s must sign it', (samlRequireSigned, assertion, response) => {
  const options = samlConfig(deps, { ...provider, samlRequireSigned }, '_request')
  expect([options.wantAssertionsSigned, options.wantAuthnResponseSigned]).toEqual([assertion, response])
})

const request = { requestId: '_request', acsUrl: 'https://reimbear.example/acs', audience: 'reimbear' }
const responseWith = (options: SamlResponseOptions = {}) =>
  Buffer.from(idp.respond(request, options), 'base64').toString()

test('the algorithms are read in every signature, whatever their spelling', () => {
  expect(() => assertSignatureAlgorithms(responseWith({ sign: 'both' }))).not.toThrow()
  expect(() => assertSignatureAlgorithms(responseWith({ algorithmAsCharacterReference: true }))).not.toThrow()
  expect(() => assertSignatureAlgorithms(responseWith({ sign: 'none' }))).not.toThrow()
  const refusedOnes: SamlResponseOptions[] = [
    { signatureAlgorithm: 'sha1' },
    { digestAlgorithm: 'sha1' },
    { sign: 'response', digestAlgorithm: 'sha1' },
    { signatureAlgorithm: 'sha1', algorithmAsCharacterReference: true },
  ]
  for (const options of refusedOnes) {
    expect(() => assertSignatureAlgorithms(responseWith(options))).toThrow('algorithm_not_allowed')
  }
  // One that signs nothing yet, among those that do.
  const withEmptyOne = responseWith().replace('</samlp:Response>', '<ds:Signature xmlns:ds="$1"/></samlp:Response>')
  expect(() => assertSignatureAlgorithms(withEmptyOne.replace('$1', 'http://www.w3.org/2000/09/xmldsig#'))).toThrow(
    'algorithm_not_allowed',
  )
})

test.each([
  '',
  'plain text',
  '<!-- a comment -->',
  '<a><b></a>',
  '<a/><b/>',
  '<a b=c/>',
  '<!DOCTYPE a [<!ENTITY b "c">]><a>&b;</a>',
])('what is not a well-formed document is refused: %j', (xml) => {
  expect(() => assertSignatureAlgorithms(xml)).toThrow('malformed_xml')
})

const inExtensions = (xml: string, content: string) =>
  xml.replace('<samlp:Status>', `<samlp:Extensions>${content}</samlp:Extensions><samlp:Status>`)

test('a response with hundreds of groups is accepted, and one with far more markup is not', () => {
  // As verbose as providers write it: the namespaces are declared again on every value.
  const group =
    '<saml:AttributeValue xmlns:xs="http://www.w3.org/2001/XMLSchema"' +
    ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="xs:string">' +
    'CN=Group,OU=Groups,DC=acme,DC=test</saml:AttributeValue>'
  const both = responseWith({ sign: 'both' })
  expect(() => assertSignatureAlgorithms(inExtensions(both, group.repeat(800)))).not.toThrow()
  const named = '<saml:Attribute Name="groups" NameFormat="basic" FriendlyName="Groups" Origin="acme"/>'
  for (const [unit, count] of [
    [group, 1_100],
    [named, 800],
    [named.replaceAll('"', "'"), 800],
  ] as const) {
    expect(() => assertSignatureAlgorithms(inExtensions(both, unit.repeat(count)))).toThrow('too_complex')
  }
})

test('a response holds two signatures at most, beside each other or nested', () => {
  const both = responseWith({ sign: 'both' })
  const signature = /<ds:Signature[\s>].*?<\/ds:Signature>/s.exec(both)?.[0] ?? ''
  const nested = signature.replace('</ds:Signature>', `<ds:Object>${signature}</ds:Object></ds:Signature>`)
  expect(() => assertSignatureAlgorithms(inExtensions(responseWith(), signature))).not.toThrow()
  expect(() => assertSignatureAlgorithms(inExtensions(both, signature))).toThrow('too_many_signatures')
  expect(() => assertSignatureAlgorithms(inExtensions(responseWith(), nested))).toThrow('too_many_signatures')
})

test('a signature has two transforms at most, in whatever namespace', () => {
  const withTransform = (transform: string, options?: SamlResponseOptions) =>
    responseWith(options).replaceAll('</ds:Transforms>', `${transform}</ds:Transforms>`)
  for (const transform of [
    '<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>',
    '<z:Transform xmlns:z="urn:example:other" Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>',
    '<Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>',
  ]) {
    expect(() => assertSignatureAlgorithms(withTransform(transform))).toThrow('too_many_transforms')
    expect(() => assertSignatureAlgorithms(withTransform(transform, { sign: 'response' }))).toThrow(
      'too_many_transforms',
    )
  }
})

test('a signature has one reference', () => {
  const twice = responseWith().replace(/<ds:Reference[\s>].*?<\/ds:Reference>/s, '$&$&')
  // Each has a transform less, so that there are not too many of those.
  const withFewTransforms = twice.replaceAll(/<ds:Transform [^>]*enveloped-signature"\/>/g, '')
  expect(() => assertSignatureAlgorithms(withFewTransforms)).toThrow('too_many_references')
})

test('a signature lists a reasonable number of namespace prefixes', () => {
  const withPrefixes = (count: number) =>
    responseWith().replace(
      /(<ds:CanonicalizationMethod [^>]*)\/>/,
      `$1><ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="${'xs '.repeat(count)}"/></ds:CanonicalizationMethod>`,
    )
  expect(() => assertSignatureAlgorithms(withPrefixes(20))).not.toThrow()
  expect(() => assertSignatureAlgorithms(withPrefixes(1_000))).toThrow('too_complex')
})

test('a failure of the database is not taken for a refusal of the response', async () => {
  const authDb = createDb('postgres://nobody@127.0.0.1:1/nowhere')
  const validation = validateSamlResponse({ ...deps, authDb }, provider, idp.respond(request))
  await expect(validation).rejects.toMatchObject({ name: 'Error', cause: { code: 'ECONNREFUSED' } })
  await authDb.$client.end()
})
