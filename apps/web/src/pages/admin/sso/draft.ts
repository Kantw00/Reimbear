import type { Provider } from '../types.ts'

export type Kind = Provider['kind']
type Signed = NonNullable<Provider['saml']>['requireSigned']

/** What the form of a provider holds, for both kinds: each shows its own part. */
export type Draft = {
  name: string
  autoProvision: boolean
  idpEntityId: string
  ssoUrl: string
  requireSigned: Signed
  emailAttribute: string
  nameAttribute: string
  /** The certificates to add, as they were pasted. */
  certificates: string
  issuer: string
  clientId: string
  clientSecret: string
  emailClaim: string
}

/** The form of a provider as it is saved, or an empty one. */
export function draftOf(provider?: Provider): Draft {
  const { name = '', autoProvision = true, saml, oidc } = provider ?? {}
  return {
    name,
    autoProvision,
    idpEntityId: saml?.idpEntityId ?? '',
    ssoUrl: saml?.ssoUrl ?? '',
    requireSigned: saml?.requireSigned ?? 'assertion',
    emailAttribute: saml?.emailAttribute ?? '',
    nameAttribute: saml?.nameAttribute ?? '',
    certificates: '',
    issuer: oidc?.issuer ?? '',
    clientId: oidc?.clientId ?? '',
    clientSecret: '',
    emailClaim: oidc?.emailClaim ?? '',
  }
}

const orNull = (text: string) => text.trim() || null

const commonOf = ({ name, autoProvision }: Draft) => ({ name: name.trim(), autoProvision })

/** The settings of the exchange with the provider. A provider that changes one of them has to be tested again. */
const samlOf = (draft: Draft) => ({
  idpEntityId: draft.idpEntityId.trim(),
  ssoUrl: draft.ssoUrl.trim(),
  requireSigned: draft.requireSigned,
  emailAttribute: orNull(draft.emailAttribute),
  nameAttribute: orNull(draft.nameAttribute),
})
const oidcOf = (draft: Draft) => ({
  issuer: draft.issuer.trim(),
  clientId: draft.clientId.trim(),
  emailClaim: orNull(draft.emailClaim),
})
const exchangeOf = (kind: Kind, draft: Draft) => (kind === 'saml' ? samlOf(draft) : oidcOf(draft))

/** Each certificate of a pasted text, which can hold several. A text without any goes as it is, to be refused. */
export function certificatesIn(text: string): string[] {
  return text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [text.trim()]
}

/** The request that adds a provider. */
export function newProvider(kind: Kind, draft: Draft) {
  if (kind === 'saml') {
    const certificates = certificatesIn(draft.certificates)
    return { kind, ...commonOf(draft), ...samlOf(draft), certificates }
  }
  return { kind, ...commonOf(draft), ...oidcOf(draft), clientSecret: draft.clientSecret.trim() }
}

type Settings = Record<string, string | boolean | null>

function difference(before: Settings, after: Settings) {
  return Object.fromEntries(Object.entries(after).filter(([field, value]) => value !== before[field]))
}

/** What changes between a provider and its form: only that is sent. A client secret counts when one was typed. */
export function changesOf(provider: Provider, draft: Draft): { changes: Settings; clearsTest: boolean } {
  const { kind } = provider
  const saved = draftOf(provider)
  const exchange = difference(exchangeOf(kind, saved), exchangeOf(kind, draft))
  const clientSecret = orNull(draft.clientSecret)
  return {
    changes: {
      ...difference(commonOf(saved), commonOf(draft)),
      ...exchange,
      ...(clientSecret !== null && { clientSecret }),
    },
    clearsTest: provider.tested && Object.keys(exchange).length > 0,
  }
}

const REQUIRED = {
  saml: ['name', 'idpEntityId', 'ssoUrl'],
  oidc: ['name', 'issuer', 'clientId'],
} as const satisfies Record<Kind, (keyof Draft)[]>
/** Needed once: they are never shown again, and stay as they are when nothing is typed. */
const REQUIRED_TO_ADD = { saml: 'certificates', oidc: 'clientSecret' } as const

/** The fields that are empty and may not be. */
export function missingIn(kind: Kind, draft: Draft, isNew: boolean): (keyof Draft)[] {
  const needed: (keyof Draft)[] = isNew ? [...REQUIRED[kind], REQUIRED_TO_ADD[kind]] : [...REQUIRED[kind]]
  return needed.filter((field) => String(draft[field]).trim() === '')
}

const OF_CERTIFICATES = ['CERTIFICATE_INVALID', 'CERTIFICATE_EXISTS', 'TOO_MANY_CERTIFICATES']
const OF_SECRET = ['OIDC_SECRET_REFUSED', 'CLIENT_SECRET_REQUIRED']
const OF_ISSUER = ['OIDC_DISCOVERY_FAILED', 'OIDC_MULTI_TENANT_ISSUER', 'SSO_PRIVATE_ADDRESS', 'SSO_URL_INVALID']

/** The field that a refusal is about, or null for one that is about the whole provider. */
export function fieldOf(kind: Kind, code: string): keyof Draft | null {
  if (OF_CERTIFICATES.includes(code)) return 'certificates'
  if (OF_SECRET.includes(code)) return 'clientSecret'
  if (code === 'PROVIDER_HAS_IDENTITIES') return kind === 'saml' ? 'idpEntityId' : 'issuer'
  if (OF_ISSUER.includes(code)) return kind === 'saml' ? 'ssoUrl' : 'issuer'
  return null
}
