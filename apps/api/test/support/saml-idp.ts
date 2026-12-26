import { randomBytes } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { InMemoryCacheProvider, type SamlConfig, ValidateInResponseTo } from '@node-saml/node-saml'
import { generate } from 'selfsigned'
import { SignedXml } from 'xml-crypto'

/** What an administrator copies from an identity provider into Reimbear. */
export type IdpSettings = {
  entityId: string
  ssoUrl: string
  /** In PEM. */
  certificate: string
}

/** What a response differs in from a valid one, whose assertion is signed with RSA-SHA256. */
export type SamlResponseOptions = {
  /** The attribute `email`, and the name id unless `nameId` is given. */
  email?: string
  nameId?: string
  sign?: 'assertion' | 'response' | 'both' | 'none'
  /** `other` signs with a key that is not the one of the certificate. */
  key?: 'own' | 'other'
  signatureAlgorithm?: 'sha256' | 'sha1'
  digestAlgorithm?: 'sha256' | 'sha1'
  /** Writes one letter of each algorithm as a character reference, which XML reads as the letter. */
  algorithmAsCharacterReference?: boolean
  /** From now. A negative number makes a response that has expired. */
  expiresInSeconds?: number
  conditions?: 'timestamps' | 'no-timestamps' | 'absent'
  /** Whether the subject confirmation says until when it holds. */
  confirmationTimestamps?: boolean
  recipient?: string
  assertionId?: string
  /** What is done to the response after it was signed. */
  tamper?:
    | 'forged-assertion-first'
    | 'signed-assertion-in-extensions'
    | 'forged-assertion-same-id'
    | 'signed-response-inside-forged'
    | 'address-changed'
    | 'comment-in-address'
    | 'entity-in-address'
}

export type FakeIdp = IdpSettings & {
  /** The value of the form field `SAMLResponse`. */
  respond(
    request: { requestId: string | null; acsUrl: string; audience: string },
    options?: SamlResponseOptions,
  ): string
}

type SigningKey = { privateKey: string; certificate: string }

const SIGNATURE_ALGORITHMS = {
  sha256: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  sha1: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
}
const DIGEST_ALGORITHMS = {
  sha256: 'http://www.w3.org/2001/04/xmlenc#sha256',
  sha1: 'http://www.w3.org/2000/09/xmldsig#sha1',
}
const EXCLUSIVE_CANONICALIZATION = 'http://www.w3.org/2001/10/xml-exc-c14n#'
const ENVELOPED_SIGNATURE = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature'

/** Whom the forged assertions name. */
const FORGED_ADDRESS = 'admin@acme.test'

async function newSigningKey(): Promise<SigningKey> {
  const pair = await generate([{ name: 'commonName', value: 'idp.test' }], { keySize: 2048, algorithm: 'sha256' })
  return { privateKey: pair.private, certificate: pair.cert }
}

// Certificates can only be made asynchronously, and `createFakeIdp` is not. So the keys are made when this module
// loads: one that no certificate handed out belongs to, and one for each identity provider a test file may create.
const MAX_IDPS = 4
const [otherKey, ...unusedKeys] = await Promise.all([
  newSigningKey(),
  ...Array.from({ length: MAX_IDPS }, newSigningKey),
])

/** Makes an identity provider with a key of its own. A test file can make four of them. */
export function createFakeIdp(entityId = 'https://idp.acme.test'): FakeIdp {
  const ownKey = unusedKeys.pop()
  if (!ownKey) throw new Error(`A test file can make ${MAX_IDPS} identity providers. Raise MAX_IDPS for more.`)
  return {
    entityId,
    ssoUrl: `${entityId}/sso`,
    certificate: ownKey.certificate,
    respond(request, options = {}) {
      const key = options.key === 'other' ? otherKey : ownKey
      return Buffer.from(buildResponse(entityId, key, request, options)).toString('base64')
    },
  }
}

/** Reads the id of the request from the address that a sign-in starts at. */
export function requestIdOf(startUrl: string): string {
  const request = new URL(startUrl).searchParams.get('SAMLRequest')
  if (!request) throw new Error('The address holds no SAMLRequest')
  const id = /\sID="([^"]+)"/.exec(inflateRawSync(Buffer.from(request, 'base64')).toString())?.[1]
  if (!id) throw new Error('The SAML request has no ID')
  return id
}

/**
 * The options of the product, with a store in memory in place of the database.
 *
 * @param base the address of the provider's SAML routes, without a slash at the end
 */
export function libraryOptions(idp: IdpSettings, base: string, requestId: string): SamlConfig {
  return {
    callbackUrl: `${base}/acs`,
    issuer: `${base}/metadata`,
    audience: `${base}/metadata`,
    idpCert: idp.certificate,
    idpIssuer: idp.entityId,
    entryPoint: idp.ssoUrl,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    validateInResponseTo: ValidateInResponseTo.always,
    requestIdExpirationPeriodMs: 600_000,
    cacheProvider: new InMemoryCacheProvider({ keyExpirationPeriodMs: 600_000 }),
    acceptedClockSkewMs: 120_000,
    maxAssertionAgeMs: 600_000,
    rejectReplayedAssertions: true,
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    disableRequestedAuthnContext: true,
    identifierFormat: null,
    generateUniqueId: () => requestId,
  }
}

function buildResponse(
  entityId: string,
  key: SigningKey,
  request: Parameters<FakeIdp['respond']>[0],
  options: SamlResponseOptions,
): string {
  const { tamper, email = 'new@acme.test' } = options
  // Wrapping a signed response needs a signature on the response.
  const signed = options.sign ?? (tamper === 'signed-response-inside-forged' ? 'both' : 'assertion')
  const sign = (xml: string, element: 'Assertion' | 'Response') =>
    signed === 'both' || signed === element.toLowerCase() ? signElement(xml, element, key, options) : xml

  const assertionId = options.assertionId ?? newId()
  const assertion = sign(assertionXml(entityId, request, { ...options, email, assertionId }), 'Assertion')
  const respondWith = (assertions: string, extensions = '') =>
    sign(responseXml(entityId, request, assertions, extensions), 'Response')
  const forged = (id: string) =>
    assertionXml(entityId, request, { ...options, email: FORGED_ADDRESS, nameId: FORGED_ADDRESS, assertionId: id })

  const tampered: Record<NonNullable<SamlResponseOptions['tamper']>, () => string> = {
    'forged-assertion-first': () => respondWith(forged(newId()) + assertion),
    'signed-assertion-in-extensions': () => respondWith(forged(newId()), assertion),
    'forged-assertion-same-id': () => {
      // The forged assertion carries a copy of the signature, and the signed one stands elsewhere.
      const signature = /<ds:Signature[\s>].*?<\/ds:Signature>/s.exec(assertion)?.[0] ?? ''
      return respondWith(forged(assertionId).replace('</saml:Issuer>', `</saml:Issuer>${signature}`), assertion)
    },
    'signed-response-inside-forged': () => responseXml(entityId, request, forged(newId()), respondWith(assertion)),
    'address-changed': () => respondWith(assertion).replaceAll(escapeXml(email), FORGED_ADDRESS),
    // After the first two labels of the domain, where `admin@acme.test.evil.test` could pass for another address.
    'comment-in-address': () => respondWith(assertion).replaceAll(/(>[^<>@]+@[^<>.]+\.[^<>.]+)/g, '$1<!-- comment -->'),
    'entity-in-address': () => {
      const [name = '', domain = ''] = escapeXml(email).split('@')
      const document = respondWith(assertion).replaceAll(`>${name}@${domain}<`, `>${name}@&domain;<`)
      return `<!DOCTYPE samlp:Response [<!ENTITY domain "${domain}">]>${document}`
    },
  }
  const xml = tamper === undefined ? respondWith(assertion) : tampered[tamper]()
  return options.algorithmAsCharacterReference
    ? xml.replaceAll(/(<ds:(?:SignatureMethod|DigestMethod) Algorithm="[^"]*)sha/g, '$1&#115;ha')
    : xml
}

function responseXml(
  entityId: string,
  { requestId, acsUrl }: { requestId: string | null; acsUrl: string },
  assertions: string,
  extensions: string,
): string {
  return [
    '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"',
    ` ID="${newId()}" Version="2.0" IssueInstant="${new Date().toISOString()}" Destination="${escapeXml(acsUrl)}"`,
    `${inResponseTo(requestId)}>`,
    `<saml:Issuer>${escapeXml(entityId)}</saml:Issuer>`,
    extensions && `<samlp:Extensions>${extensions}</samlp:Extensions>`,
    '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>',
    assertions,
    '</samlp:Response>',
  ].join('')
}

function assertionXml(
  entityId: string,
  { requestId, acsUrl, audience }: { requestId: string | null; acsUrl: string; audience: string },
  options: SamlResponseOptions & { email: string; assertionId: string },
): string {
  const { email, nameId = email, conditions = 'timestamps', recipient = acsUrl } = options
  const expires = Date.now() + (options.expiresInSeconds ?? 300) * 1000
  // Five minutes of validity at least, so that an expired response is refused for its end and not for its start.
  const issued = new Date(Math.min(Date.now(), expires - 300_000)).toISOString()
  const until = ` NotOnOrAfter="${new Date(expires).toISOString()}"`
  const validity = conditions === 'timestamps' ? ` NotBefore="${issued}"${until}` : ''
  const attribute = (name: string, value: string) =>
    `<saml:Attribute Name="${name}"><saml:AttributeValue>${escapeXml(value)}</saml:AttributeValue></saml:Attribute>`
  return [
    `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${escapeXml(options.assertionId)}"`,
    ` Version="2.0" IssueInstant="${issued}">`,
    `<saml:Issuer>${escapeXml(entityId)}</saml:Issuer>`,
    '<saml:Subject>',
    `<saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified">${escapeXml(nameId)}</saml:NameID>`,
    '<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">',
    `<saml:SubjectConfirmationData Recipient="${escapeXml(recipient)}"${inResponseTo(requestId)}`,
    `${options.confirmationTimestamps === false ? '' : until}/>`,
    '</saml:SubjectConfirmation>',
    '</saml:Subject>',
    conditions !== 'absent' &&
      `<saml:Conditions${validity}><saml:AudienceRestriction><saml:Audience>${escapeXml(audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`,
    `<saml:AuthnStatement AuthnInstant="${issued}"><saml:AuthnContext>`,
    '<saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:unspecified</saml:AuthnContextClassRef>',
    '</saml:AuthnContext></saml:AuthnStatement>',
    '<saml:AttributeStatement>',
    attribute('email', email),
    attribute('givenName', 'New'),
    attribute('surname', 'Person'),
    '</saml:AttributeStatement>',
    '</saml:Assertion>',
  ]
    .filter((part) => part !== false)
    .join('')
}

/** Signs the assertion or the response of a document. The signature goes after its issuer, where the schema wants it. */
function signElement(
  xml: string,
  element: 'Assertion' | 'Response',
  key: SigningKey,
  { signatureAlgorithm = 'sha256', digestAlgorithm = 'sha256' }: SamlResponseOptions,
): string {
  const target = `/*[local-name(.)='${element}']`
  const signer = new SignedXml({
    privateKey: key.privateKey,
    publicCert: key.certificate,
    signatureAlgorithm: SIGNATURE_ALGORITHMS[signatureAlgorithm],
    canonicalizationAlgorithm: EXCLUSIVE_CANONICALIZATION,
  })
  signer.addReference({
    xpath: target,
    transforms: [ENVELOPED_SIGNATURE, EXCLUSIVE_CANONICALIZATION],
    digestAlgorithm: DIGEST_ALGORITHMS[digestAlgorithm],
  })
  signer.computeSignature(xml, {
    prefix: 'ds',
    location: { reference: `${target}/*[local-name(.)='Issuer']`, action: 'after' },
  })
  return signer.getSignedXml()
}

function newId(): string {
  return `_${randomBytes(16).toString('hex')}`
}

function inResponseTo(requestId: string | null): string {
  return requestId === null ? '' : ` InResponseTo="${escapeXml(requestId)}"`
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
