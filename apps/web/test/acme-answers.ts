import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { json } from './api-mock.ts'

/** The answers of the API about Acme, for the tests of the pages after sign-in. */

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f${end}`

export const acme = { id: id('0a01'), name: 'Acme', roles: ['admin'], ssoRequired: false }

/** Another company, for someone who works in two. */
export const bravo = { ...acme, id: id('0b0b'), name: 'Bravo' }
export const inTwoCompanies = { 'GET /api/companies': () => json({ companies: [acme, bravo] }) }
/** Goes to the other company with the switcher of the frame. */
export const goToBravo = async () =>
  userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Company' }), 'Bravo')

export const ada = {
  id: id('1c03'),
  userId: id('0c03'),
  name: 'Ada Admin',
  email: 'ada@acme.test',
  roles: ['admin'],
  emergencyAccess: true,
  origin: 'founder',
  hasSecondFactor: true,
  hasPassword: true,
  joinedAt: '2026-02-26T09:00:00.000Z',
}
export const eve = {
  ...ada,
  id: id('1c04'),
  userId: id('0c04'),
  name: 'Eve Employee',
  email: 'eve@acme.test',
  roles: ['employee'],
  emergencyAccess: false,
  origin: 'invitation',
  hasSecondFactor: false,
}
export const nora = {
  id: id('0d01'),
  email: 'nora@acme.test',
  roles: ['employee', 'accountant'],
  expiresAt: '2026-03-18T12:00:00.000Z',
  invitedBy: ada.name,
}

/** The session of a member, by password or through the identity provider of Acme. */
function sessionOf(member: typeof ada, throughSso = false) {
  const user = { id: member.userId, name: member.name, email: member.email, locale: 'en' }
  return {
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user,
        method: throughSso ? 'saml' : 'password+totp',
        next: null,
        ssoCompanyId: throughSso ? acme.id : null,
      }),
    'GET /api/companies': () => json({ companies: [{ ...acme, roles: member.roles }] }),
    'GET /api/companies/current': () =>
      json({ ...acme, roles: member.roles, country: 'CH', currency: 'CHF', locale: 'de', memberId: member.id }),
  }
}

export const signedInAsAda = sessionOf(ada)
export const signedInAsEve = sessionOf(eve)

export const membersOfAcme = {
  ...signedInAsAda,
  'GET /api/members': () => json({ members: [ada, eve] }),
  'GET /api/invitations': () => json({ invitations: [nora] }),
  // The server does not know teams yet.
  'GET /api/teams': () => json({ code: 'NOT_FOUND' }, 404),
}

const RECORD = 'reimbear-verify=0123456789abcdef0123456789abcdef'
const domainOf = (end: string, domain: string, verified: boolean) => ({
  id: id(end),
  domain,
  verified,
  record: { name: `_reimbear-verify.${domain}`, value: RECORD },
})

const common = { enabled: true, autoProvision: true, testedAt: null, onlyWayFor: 0 }

export const samlProvider = {
  ...common,
  id: id('0e01'),
  kind: 'saml',
  name: 'Acme',
  tested: true,
  domains: [domainOf('0f01', 'acme.example', true), domainOf('0f02', 'acme.test', false)],
  saml: {
    idpEntityId: 'https://idp.test/saml',
    ssoUrl: 'https://idp.test/saml/sign-in',
    certificates: [{ id: 'a'.repeat(64), subject: 'CN=Acme sign-in', expiresAt: '2036-03-14T12:00:00.000Z' }],
    requireSigned: 'assertion',
    emailAttribute: null,
    nameAttribute: null,
    entityId: 'https://reimbear.example/api/sso/acme/saml/metadata',
    acsUrl: 'https://reimbear.example/api/sso/acme/saml/acs',
    metadataUrl: 'https://reimbear.example/api/sso/acme/saml/metadata',
  },
}
export const oidcProvider = {
  ...common,
  id: id('0e02'),
  kind: 'oidc',
  name: 'Acme Nordic',
  tested: true,
  domains: [domainOf('0f03', 'nordic.acme.test', true)],
  oidc: {
    issuer: 'https://login.nordic.test',
    clientId: 'reimbear',
    emailClaim: null,
    redirectUri: 'https://reimbear.example/api/sso/nordic/oidc/callback',
  },
}

/** What the page of single sign-on asks for. */
export const ssoOfAcme = ({ tested = true, required = false, provider = samlProvider as object } = {}) => ({
  ...signedInAsAda,
  'GET /api/companies': () => json({ companies: [{ ...acme, ssoRequired: required }] }),
  'GET /api/members': () => json({ members: [ada, eve] }),
  'GET /api/sso/providers': () => json({ providers: [{ ...provider, tested }] }),
})

/** The log of Acme: events numbered down from `last`, as the server gives them. */
export function eventsOf(last: number, count = 50) {
  return Array.from({ length: Math.min(last, count) }, (_, index) => ({
    seq: last - index,
    occurredAt: '2026-03-12T09:14:00.000Z',
    actorId: ada.userId,
    actorName: ada.name,
    actorEmail: ada.email,
    action: 'member.roles-changed',
    targetId: eve.id,
    targetName: eve.name,
    targetEmail: eve.email,
    data: { userId: eve.userId, previousRoles: ['employee'], roles: ['employee', 'manager'] },
  }))
}
export const activityOfAcme = {
  ...signedInAsAda,
  'GET /api/audit-events': () => json({ events: eventsOf(3) }),
}

const here = {
  id: id('0b01'),
  method: 'password+totp',
  createdAt: '2026-03-12T07:31:00.000Z',
  lastSeenAt: '2026-03-12T09:14:00.000Z',
  current: true,
}
export const elsewhere = { ...here, id: id('0b02'), method: 'password+recovery', current: false }

export const accountOfAda = {
  ...signedInAsAda,
  'GET /api/account/sessions': () => json({ sessions: [here, elsewhere] }),
}
export const signedInThroughSso = {
  ...sessionOf(eve, true),
  'GET /api/account/sessions': () => json({ sessions: [{ ...here, method: 'saml' }] }),
}

/** What every page after sign-in asks for when it opens. */
export const HAPPY_ANSWERS = { ...membersOfAcme, ...ssoOfAcme(), ...activityOfAcme, ...accountOfAda }
