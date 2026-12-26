import { eq } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { sessionCookieName } from '../src/auth/cookies.ts'
import { base32Decode, hotp } from '../src/auth/totp.ts'
import { authUser, membership, ssoIdentity, ssoProvider } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import {
  emptyIdentity,
  queuedEmails,
  queuedTo,
  requireSso,
  seedCompany,
  seedInvitation,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { insertDomain } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { type Call, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

// Whoever came by single sign-on has no password. These tests follow Vera, who works at Acme and signs in through its
// provider, when that way in is closed or opens too little.

const PASSWORD = 'correct horse battery staple'
const VERA = 'vera@acme.test'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let call: Call
let acme: { id: string }
let bravo: { id: string }
let provider: { id: string }
let admin: { id: string; cookie: string }

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, { background: true })
  call = server.call
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await emptyIdentity(superDb)
  acme = await seedCompany(superDb, { name: 'Acme' })
  bravo = await seedCompany(superDb, { name: 'Bravo' })
  provider = await seedProvider(superDb, acme.id, { kind: 'oidc', tested: true, verifiedDomain: 'acme.test' })
  const { id } = await seedPerson(superDb, { email: 'ada@other.test', password: PASSWORD, secondFactor: true })
  await seedMember(superDb, acme.id, id, ['admin'], { emergencyAccess: true })
  await seedMember(superDb, bravo.id, id, ['admin'])
  admin = { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
  await colleague(VERA)
})

/** Adds someone who came to Acme through its provider. */
async function colleague(email: string, locale: 'en' | 'fr' = 'en'): Promise<{ id: string }> {
  const { id } = await seedPerson(superDb, { email, locale })
  await seedMember(superDb, acme.id, id, ['employee'])
  await superDb.insert(ssoIdentity).values({ providerId: provider.id, subject: email, userId: id })
  return { id }
}

async function veraId(): Promise<{ id: string }> {
  const [vera] = await superDb.select({ id: authUser.id }).from(authUser).where(eq(authUser.emailNormalized, VERA))
  if (!vera) throw new Error('Vera has no account')
  return vera
}

const changeProvider = (enabled: boolean, id = provider.id) =>
  call('PATCH', `/api/sso/providers/${id}`, { cookie: admin.cookie, company: acme.id, body: { enabled } })

async function askForLink(email = VERA): Promise<void> {
  const answer = await call('POST', '/api/password/forgot', { body: { email } })
  expect([answer.statusCode, answer.json()]).toEqual([200, { ok: true }])
}

/** Waits for the email that answers a request for a link, and returns its token. */
async function tokenSent(): Promise<string> {
  await expect.poll(() => queuedTo(superDb, 'reset-password')).toEqual([VERA])
  return (await queuedEmails(superDb, 'reset-password'))[0]?.data.link?.split('#token=')[1] ?? ''
}

function cookieOf(answer: LightMyRequestResponse): string {
  const name = sessionCookieName(new URL(valid.PUBLIC_URL))
  return `${name}=${answer.cookies.find((cookie) => cookie.name === name)?.value}`
}

/** Chooses the first password with the token of a link, signs in and sets up the second factor. */
async function choosePassword(token: string): Promise<string> {
  const chosen = await call('POST', '/api/password/reset', { body: { token, password: PASSWORD } })
  expect(chosen.statusCode).toBe(204)
  const pending = await call('POST', '/api/session/password', { body: { email: VERA, password: PASSWORD } })
  expect([pending.statusCode, pending.json()]).toEqual([200, { next: 'second-factor-setup' }])
  const cookie = cookieOf(pending)
  const secret = base32Decode((await call('POST', '/api/second-factor/setup', { cookie })).json().secret)
  const code = hotp(secret, Math.floor(Date.now() / 30_000))
  const confirmed = await call('POST', '/api/second-factor/confirm', { cookie, body: { code } })
  expect(confirmed.statusCode).toBe(200)
  return cookieOf(confirmed)
}

/** Whether a session opens a company: 200, or the code of the refusal. */
async function entering(cookie: string, company: { id: string }): Promise<number | string> {
  const answer = await call('GET', '/api/companies/current', { cookie, company: company.id })
  return answer.statusCode === 200 ? 200 : answer.json().code
}

test('once the provider is off, a link gives the first password, and the company opens again', async () => {
  expect((await changeProvider(false)).statusCode).toBe(200)
  await askForLink()
  const cookie = await choosePassword(await tokenSent())
  expect(await entering(cookie, acme)).toBe(200)
})

test('while the provider answers for the address, the email leads to the sign-in of the company', async () => {
  await askForLink()
  await expect
    .poll(() => queuedEmails(superDb, 'use-company-sign-in'))
    .toEqual([
      {
        to: VERA,
        locale: 'en',
        template: 'use-company-sign-in',
        data: { companyName: 'Acme', link: 'https://reimbear.example/sign-in' },
      },
    ])
  expect(await queuedTo(superDb, 'reset-password')).toEqual([])
})

test('an address that nobody has gets no email', async () => {
  await askForLink('nobody@acme.test')
  await askForLink()
  await expect.poll(() => queuedTo(superDb, 'use-company-sign-in')).toEqual([VERA])
})

test('someone invited by a second company gets a password there, which does not open the first', async () => {
  const { token } = await seedInvitation(superDb, bravo.id, VERA, ['employee'])
  const invitation = { companyId: bravo.id, token }
  const shown = (await call('POST', '/api/invitations/inspect', { body: invitation })).json()
  expect(shown).toMatchObject({ accountExists: true, needsPassword: true })
  const asked = await call('POST', '/api/invitations/password-link', { body: invitation })
  expect([asked.statusCode, asked.json()]).toEqual([200, { ok: true }])

  const cookie = await choosePassword(await tokenSent())
  expect((await call('POST', '/api/invitations/inspect', { body: invitation })).json().needsPassword).toBe(false)
  const accepted = await call('POST', '/api/invitations/accept', { cookie, body: { ...invitation, email: VERA } })
  expect([accepted.statusCode, accepted.json()]).toEqual([200, { next: null }])
  expect(await entering(cookie, bravo)).toBe(200)
  // The provider of Acme answers for this address, so whoever it shuts out stays out.
  expect(await entering(cookie, acme)).toBe('SSO_REQUIRED')

  expect((await changeProvider(false)).statusCode).toBe(200)
  expect(await entering(cookie, acme)).toBe(200)
  expect((await changeProvider(true)).statusCode).toBe(200)
  expect(await entering(cookie, acme)).toBe('SSO_REQUIRED')
})

test('a provider that still knows the person is not gone round through a mailbox in a domain that was given up', async () => {
  // The provider gives Vera a new address by now. Her account keeps the old one, whose domain anyone may have.
  await superDb.execute('delete from auth.sso_domain')
  await insertDomain(superDb, { id: provider.id, companyId: acme.id }, 'acme.test', { verified: false })
  await insertDomain(superDb, { id: provider.id, companyId: acme.id }, 'new.test', { verified: true })
  await askForLink()
  await expect.poll(() => queuedTo(superDb, 'use-company-sign-in')).toEqual([VERA])
  expect((await queuedEmails(superDb, 'use-company-sign-in'))[0]?.data.companyName).toBe('Acme')
  expect(await queuedTo(superDb, 'reset-password')).toEqual([])

  // Another company gives a reason for a password, which leaves Acme closed.
  await seedMember(superDb, bravo.id, (await veraId()).id, ['employee'])
  await askForLink()
  const cookie = await choosePassword(await tokenSent())
  expect([await entering(cookie, bravo), await entering(cookie, acme)]).toEqual([200, 'SSO_REQUIRED'])
  expect((await changeProvider(false)).statusCode).toBe(200)
  expect(await entering(cookie, acme)).toBe(200)
})

test('an invitation back to a company whose provider still knows the person gives no password', async () => {
  await superDb.execute('delete from auth.sso_domain')
  const { id } = await veraId()
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, id))
  const { token } = await seedInvitation(superDb, acme.id, VERA, ['accountant'])
  const body = { companyId: acme.id, token }
  expect((await call('POST', '/api/invitations/inspect', { body })).json().needsPassword).toBe(false)
  const asked = await call('POST', '/api/invitations/password-link', { body })
  expect([asked.statusCode, asked.json()]).toEqual([409, { code: 'PASSWORD_NOT_NEEDED' }])

  expect((await changeProvider(false)).statusCode).toBe(200)
  expect((await call('POST', '/api/invitations/inspect', { body })).json().needsPassword).toBe(true)
})

test('a first password opens no company that requires single sign-on', async () => {
  // The provider of Acme now answers for another domain only, and does not know Vera.
  await superDb.delete(ssoIdentity)
  await superDb.execute('delete from auth.sso_domain')
  await insertDomain(superDb, { id: provider.id, companyId: acme.id }, 'elsewhere.test', { verified: true })
  await requireSso(superDb, acme.id)
  await askForLink()
  expect(await entering(await choosePassword(await tokenSent()), acme)).toBe('SSO_REQUIRED')
})

test('a password from before single sign-on opens the company as it always did', async () => {
  const { id } = await seedPerson(superDb, { email: 'max@acme.test', password: PASSWORD, secondFactor: true })
  await seedMember(superDb, acme.id, id, ['employee'])
  await superDb.insert(ssoIdentity).values({ providerId: provider.id, subject: 'max', userId: id })
  const { cookie } = await seedSession(superDb, id, 'password+totp')
  expect(await entering(cookie, acme)).toBe(200)
})

test('an invitation of the company itself is accepted through its provider', async () => {
  const invitee = 'invited@acme.test'
  await seedPerson(superDb, { email: invitee })
  const { token } = await seedInvitation(superDb, acme.id, invitee, ['employee'])
  const body = { companyId: acme.id, token }
  const shown = (await call('POST', '/api/invitations/inspect', { body })).json()
  expect(shown).toMatchObject({ accountExists: true, needsPassword: false })
  const asked = await call('POST', '/api/invitations/password-link', { body })
  expect([asked.statusCode, asked.json()]).toEqual([409, { code: 'PASSWORD_NOT_NEEDED' }])
})

test('a link is asked for with a valid invitation only, and three times an hour with those of the sign-in page', async () => {
  const over = await seedInvitation(superDb, bravo.id, 'gone@acme.test', ['employee'], { expired: true })
  const { token } = await seedInvitation(superDb, bravo.id, VERA, ['employee'])
  const ask = (secret: string) =>
    call('POST', '/api/invitations/password-link', { body: { companyId: bravo.id, token: secret } })
  for (const secret of [over.token, 'x'.repeat(43)]) {
    expect((await ask(secret)).json()).toEqual({ code: 'INVITATION_GONE' })
  }
  await askForLink()
  expect([(await ask(token)).statusCode, (await ask(token)).statusCode]).toEqual([200, 200])
  expect((await ask(token)).json()).toEqual({ code: 'RATE_LIMITED', retryAfter: expect.any(Number) })
})

test('the administrators see how many people a provider alone lets in, and these get an email when it stops', async () => {
  await colleague('zoe@acme.test', 'fr')
  // Someone who has a password, someone who left, and someone whom another provider lets in have another way or no need.
  const max = await colleague('max@acme.test')
  await superDb.update(authUser).set({ passwordHash: 'has one' }).where(eq(authUser.id, max.id))
  const gone = await seedPerson(superDb, { email: 'gone@acme.test' })
  await seedMember(superDb, acme.id, gone.id, ['employee'], { removed: true })
  await superDb.insert(ssoIdentity).values({ providerId: provider.id, subject: 'gone', userId: gone.id })
  await colleague('both@second.test')
  const second = await seedProvider(superDb, acme.id, { kind: 'oidc', verifiedDomain: 'second.test' })
  const known = await colleague('known@acme.test')
  await superDb.insert(ssoIdentity).values({ providerId: second.id, subject: 'known', userId: known.id })

  const onlyWayFor = async () => {
    const answer = await call('GET', '/api/sso/providers', { cookie: admin.cookie, company: acme.id })
    const found = answer.json().providers.find(({ id }: { id: string }) => id === provider.id)
    return found.onlyWayFor
  }
  expect(await onlyWayFor()).toBe(2)
  await call('PATCH', `/api/sso/providers/${provider.id}`, {
    cookie: admin.cookie,
    company: acme.id,
    body: { name: 'Renamed' },
  })
  expect(await queuedTo(superDb, 'sso-stopped')).toEqual([])

  expect((await changeProvider(false)).statusCode).toBe(200)
  const link = 'https://reimbear.example/password/forgot'
  const sent = await queuedEmails(superDb, 'sso-stopped')
  expect(sent.sort((a, b) => a.to.localeCompare(b.to))).toEqual([
    { to: VERA, locale: 'en', template: 'sso-stopped', data: { companyName: 'Acme', link } },
    { to: 'zoe@acme.test', locale: 'fr', template: 'sso-stopped', data: { companyName: 'Acme', link } },
  ])

  // They were told already.
  const removed = await call('DELETE', `/api/sso/providers/${provider.id}`, { cookie: admin.cookie, company: acme.id })
  expect([removed.statusCode, (await queuedTo(superDb, 'sso-stopped')).length]).toEqual([204, 2])
})

test('deleting a provider that is on tells the people whom it alone let in', async () => {
  const path = `/api/sso/providers/${provider.id}`
  expect((await call('DELETE', path, { cookie: admin.cookie, company: acme.id })).statusCode).toBe(204)
  expect(await superDb.$count(ssoProvider)).toBe(0)
  expect(await queuedTo(superDb, 'sso-stopped')).toEqual([VERA])
  await askForLink()
  expect(await entering(await choosePassword(await tokenSent()), acme)).toBe(200)
})
