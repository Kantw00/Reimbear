import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import pg from 'pg'
import { sharedEnvironment } from './environment.ts'
import { answerOf, newId, PASSWORD, type Person } from './people.ts'
import { daysAgo } from './receipts.ts'

// Everything that a company has and that a request can name by its id.

/** The table that holds the objects of each kind. The words are those of the requests below. */
const TABLES = {
  member: 'auth.membership',
  invitation: 'auth.invitation',
  provider: 'auth.sso_provider',
  domain: 'auth.sso_domain',
  team: 'app.team',
  account: 'app.bank_account',
  category: 'app.category',
  project: 'app.project',
  rule: 'app.expense_rule',
  rate: 'app.vat_rate',
  receipt: 'app.receipt',
  picture: 'app.look_asset',
  expense: 'app.expense',
  trip: 'app.mileage_trip',
  vehicle: 'app.vehicle',
  mileageRate: 'app.mileage_rate',
  report: 'app.report',
  export: 'app.export',
  payment: 'app.payment_batch',
  place: 'app.policy_amount',
  exception: 'app.policy_amount',
} as const

/** Where one table holds two kinds: which of its rows are meant. */
const ONLY: Partial<Record<keyof typeof TABLES, string>> = {
  place: "team_id is null and subject = 'night'",
  exception: 'team_id is not null',
}

export type Kind = keyof typeof TABLES | 'person'

type Request = { method: string; path: string; of: Kind; body?: object; query?: string; status?: number }

const VERSION = { version: 1 }
/** Some requests ask again who it is. */
const PROOF = { password: PASSWORD }

/** Each request that names an object, with a body that is right in every other way. */
export const REQUESTS: readonly Request[] = [
  { method: 'PATCH', path: '/api/members/{id}', of: 'member', body: { emergencyAccess: false } },
  { method: 'DELETE', path: '/api/members/{id}', of: 'member' },
  { method: 'POST', path: '/api/invitations/{id}/resend', of: 'invitation' },
  { method: 'DELETE', path: '/api/invitations/{id}', of: 'invitation' },
  { method: 'PATCH', path: '/api/sso/providers/{id}', of: 'provider', body: { name: 'Ours' } },
  { method: 'POST', path: '/api/sso/providers/{id}/domains', of: 'provider', body: { domain: 'ours.test' } },
  { method: 'DELETE', path: '/api/sso/providers/{id}/domains/{domainId}', of: 'provider' },
  {
    ...{ method: 'POST', path: '/api/sso/providers/{id}/verify-domain', of: 'provider' },
    body: { domain: 'ours.test' },
  },
  { method: 'POST', path: '/api/sso/providers/{id}/test', of: 'provider' },
  { method: 'DELETE', path: '/api/sso/providers/{id}', of: 'provider' },
  { method: 'PATCH', path: '/api/people/{userId}', of: 'person', body: { managerId: null } },
  { method: 'PATCH', path: '/api/teams/{id}', of: 'team', body: { name: 'Ours' } },
  { method: 'PUT', path: '/api/teams/{id}/members', of: 'team', body: { add: [], remove: [] } },
  { method: 'POST', path: '/api/bank-accounts/{id}/confirm', of: 'account', body: PROOF },
  { method: 'POST', path: '/api/bank-accounts/{id}/use-again', of: 'account', body: PROOF },
  { method: 'POST', path: '/api/bank-accounts/{id}/refuse', of: 'account' },
  { method: 'PATCH', path: '/api/categories/{id}', of: 'category', body: { name: 'Ours' } },
  { method: 'PATCH', path: '/api/projects/{id}', of: 'project', body: { name: 'Ours' } },
  { method: 'PATCH', path: '/api/rules/{id}', of: 'rule', body: { level: 'warn' } },
  { method: 'DELETE', path: '/api/rules/{id}', of: 'rule' },
  { method: 'DELETE', path: '/api/vat-rates/{id}', of: 'rate' },
  { method: 'GET', path: '/api/receipts/{id}', of: 'receipt' },
  { method: 'GET', path: '/api/receipts/{id}/pages/{page}', of: 'receipt' },
  { method: 'GET', path: '/api/receipts/{id}/original', of: 'receipt' },
  { method: 'DELETE', path: '/api/receipts/{id}', of: 'receipt' },
  { method: 'GET', path: '/api/look/assets/{id}', of: 'picture' },
  { method: 'GET', path: '/api/look/draft/assets/{id}', of: 'picture' },
  { method: 'GET', path: '/api/expenses/{id}', of: 'expense' },
  { method: 'PATCH', path: '/api/expenses/{id}', of: 'expense', body: { ...VERSION, note: 'Ours' } },
  { method: 'DELETE', path: '/api/expenses/{id}', of: 'expense' },
  { method: 'PATCH', path: '/api/vehicles/{id}', of: 'vehicle', body: { name: 'Ours' } },
  { method: 'PATCH', path: '/api/mileage/{expenseId}', of: 'trip', body: { ...VERSION, note: 'Ours' } },
  { method: 'DELETE', path: '/api/mileage/rates/{id}', of: 'mileageRate' },
  { method: 'GET', path: '/api/reports/{id}', of: 'report' },
  { method: 'PATCH', path: '/api/reports/{id}', of: 'report', body: { ...VERSION, title: 'Ours' } },
  { method: 'DELETE', path: '/api/reports/{id}', of: 'report' },
  { method: 'POST', path: '/api/reports/{id}/submit', of: 'report', body: { ...VERSION, explanations: [] } },
  { method: 'POST', path: '/api/reports/{id}/withdraw', of: 'report', body: VERSION },
  { method: 'POST', path: '/api/reports/{id}/comments', of: 'report', body: { body: 'Ours' } },
  { method: 'POST', path: '/api/approvals/{id}/approve', of: 'report', body: VERSION },
  { method: 'POST', path: '/api/approvals/{id}/refuse', of: 'report', body: { ...VERSION, reason: 'Ours' } },
  {
    ...{ method: 'POST', path: '/api/approvals/{id}/ask-correction', of: 'report' },
    body: { ...VERSION, reason: 'Ours' },
  },
  { method: 'PATCH', path: '/api/review/expenses/{id}', of: 'expense', body: { ...VERSION, projectId: null } },
  { method: 'POST', path: '/api/review/{id}/return', of: 'report', body: { ...VERSION, reason: 'Ours' } },
  { method: 'POST', path: '/api/review/{id}/reverse', of: 'report', body: { id: newId(), reason: 'Ours' } },
  { method: 'GET', path: '/api/exports/{id}/file', of: 'export', query: '?format=csv' },
  { method: 'GET', path: '/api/exports/{id}/receipts', of: 'export' },
  { method: 'GET', path: '/api/payments/{id}/file', of: 'payment' },
  { method: 'POST', path: '/api/payments/{id}/reimbursed', of: 'payment' },
  {
    ...{ method: 'POST', path: '/api/payments/{id}/cancel', of: 'payment' },
    body: { notSent: true, reason: 'Ours' },
  },
  // It answers as for somebody whom nobody knows.
  { method: 'POST', path: '/api/privacy/leavers/{userId}/export', of: 'person', body: PROOF, status: 422 },
  { method: 'PATCH', path: '/api/policy/places/{id}', of: 'place', body: { amount: 21000 } },
  { method: 'DELETE', path: '/api/policy/places/{id}', of: 'place' },
  { method: 'PATCH', path: '/api/policy/exceptions/{id}', of: 'exception', body: { amount: 12000 } },
  { method: 'DELETE', path: '/api/policy/exceptions/{id}', of: 'exception' },
]

/** The address of a request, with the ids that it needs. */
export const addressOf = (path: string, of: Kind, ids: Record<Kind, string>): string =>
  path
    .replace(/\{(id|userId|expenseId)\}/, ids[of])
    .replace('{domainId}', ids.domain)
    .replace('{page}', '1')

/** What the API has besides, and why it is not in `REQUESTS`. */
export const LEFT_OUT = [
  // The sessions of the person who asks, in every company.
  'DELETE /api/account/sessions/{id}',
  // The provider has no certificate here: it is OpenID Connect.
  'POST /api/sso/providers/{id}/certificates',
  'DELETE /api/sso/providers/{id}/certificates/{certificateId}',
  // For somebody who has not signed in yet, so they name the company themselves.
  'POST /api/sso/{companyId}/{providerId}/start',
  'GET /api/sso/{companyId}/{providerId}/oidc/callback',
  'GET /api/sso/{companyId}/{providerId}/saml/metadata',
  'POST /api/sso/{companyId}/{providerId}/saml/acs',
  // It names a year.
  'GET /api/mileage/years/{year}',
]

/** Every request of the API that has something to fill in in its address. */
export async function requestsOfApi(): Promise<string[]> {
  const file = join(import.meta.dirname, '..', '..', 'packages', 'api-types', 'openapi.json')
  const { paths } = JSON.parse(await readFile(file, 'utf8')) as { paths: Record<string, object> }
  return Object.entries(paths)
    .filter(([path]) => path.includes('{'))
    .flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`))
}

/** Makes one of each object that nothing else in the tests makes. */
export async function makeTheRest(administrator: Person, accountant: Person, picture: Buffer): Promise<void> {
  const { ask } = administrator
  const team = newId()
  await answerOf(ask('POST', '/api/teams', { id: team, name: 'Sales' }))
  const night = { id: newId(), country: 'PT', city: null, cityId: null, amount: 18000 }
  await answerOf(ask('POST', '/api/policy/places', night))
  await answerOf(ask('POST', '/api/policy/exceptions', { id: newId(), teamId: team, subject: 'guests', amount: 9000 }))
  await answerOf(ask('POST', '/api/projects', { id: newId(), name: 'Trade fair' }))
  await answerOf(ask('POST', '/api/invitations', { email: 'later@boreal.test', roles: ['employee'] }))
  await answerOf(ask('PUT', '/api/mileage/rates', { vehicleKind: 'bicycle', fromDay: daysAgo(-1), perKm: '0.25' }))
  await answerOf(ask('POST', '/api/look/assets?kind=icon', picture))
  const rate = { id: newId(), rate: 850, label: 'Overseas', from: daysAgo(30) }
  await answerOf(accountant.ask('POST', '/api/vat-rates', rate))
  const { issuer, clientId, clientSecret } = sharedEnvironment().keycloak
  const provider = { kind: 'oidc', name: 'Keycloak', issuer, clientId, clientSecret }
  const { id } = await answerOf<{ id: string }>(ask('POST', '/api/sso/providers', provider))
  await answerOf(ask('POST', `/api/sso/providers/${id}/domains`, { domain: 'boreal.test' }))
}

/** The id of one object of each kind that a company has. */
export async function objectsOf(companyId: string): Promise<Record<Kind, string>> {
  const { superuserUrl } = sharedEnvironment().installations.expenses
  const client = new pg.Client({ connectionString: superuserUrl })
  await client.connect()
  try {
    const found: [string, string][] = []
    for (const [kind, table] of Object.entries(TABLES)) {
      const column = kind === 'trip' ? 'expense_id' : 'id'
      const only = ONLY[kind as keyof typeof TABLES] ?? 'true'
      const { rows } = await client.query(
        `select ${column} as id from ${table} where company_id = $1 and ${only} limit 1`,
        [companyId],
      )
      if (!rows[0]) throw new Error(`The company has no ${kind}`)
      found.push([kind, rows[0].id])
    }
    const { rows } = await client.query('select user_id as id from auth.membership where company_id = $1', [companyId])
    found.push(['person', rows[0].id])
    return Object.fromEntries(found) as Record<Kind, string>
  } finally {
    await client.end()
  }
}
