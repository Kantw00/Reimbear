import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import type { Role } from '@reimbear/core'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { SessionMethod } from '../src/auth/sessions.ts'
import { authCompany, authUser, invitation, membership, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { companySettings } from '../src/db/schema.ts'
import { lockCompany, withCompany } from '../src/db/with-company.ts'
import type { EmailTemplate } from '../src/jobs/email.ts'
import {
  queuedEmails,
  queuedTo as queuedToIn,
  requireSso,
  seedCompany,
  seedInvitation,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, rawRows as rawRowsOf } from './support/rows.ts'
import { startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

/** A member of a company with a full session. */
type Actor = { userId: string; memberId: string; email: string; companyId: string; cookie: string }

const PASSWORD = 'correct horse battery staple'
const newPerson = { name: 'Nora New', password: PASSWORD }
const token = valid.SETUP_TOKEN

// The mail server is shared with the other test files, so every address here is in a domain of this file.
const at = (name: string) => `${name}@companies.test`

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let openServer: Awaited<ReturnType<typeof startTestServer>>
/** The lines that `server` wrote to its log during the test. */
const logged: string[] = []
let company: { id: string }
let admin: Actor
let employee: Actor

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      logged.push(String(chunk))
      done()
    },
  })
  server = await startTestServer(database, { background: true, env: { LOG_LEVEL: 'warn' }, build: { logStream } })
  openServer = await startTestServer(database, { env: { SIGNUPS: 'open' } })
})

afterAll(async () => {
  await openServer?.stop()
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const empty = () =>
  superDb.execute(
    'truncate auth."user", auth.company, auth.outbox, auth.rate_limit, app.company_settings, app.audit_event cascade',
  )

// Each test has its own company in French, with an administrator and an employee.
beforeEach(async () => {
  await empty()
  logged.length = 0
  company = await seedCompany(superDb, { name: 'Acme', locale: 'fr' })
  admin = await seedActor(company.id, 'admin', ['admin'])
  employee = await seedActor(company.id, 'employee', ['employee'])
})

async function seedActor(
  companyId: string,
  name: string,
  roles: Role[],
  options: { emergencyAccess?: boolean; password?: string; secondFactor?: boolean } = {},
): Promise<Actor> {
  const { emergencyAccess = false, ...person } = options
  const { id: userId, email } = await seedPerson(superDb, { email: at(name), name, ...person })
  const { id: memberId } = await seedMember(superDb, companyId, userId, roles, { emergencyAccess })
  return { userId, memberId, email, companyId, cookie: await signedIn({ id: userId }) }
}

const call: typeof server.call = (...request) => server.call(...request)
const as = ({ cookie, companyId }: Actor, method: string, url: string, body?: unknown) =>
  call(method, url, { cookie, company: companyId, body })

const signedIn = async (person: { id: string }, method: SessionMethod = 'password+totp') =>
  (await seedSession(superDb, person.id, method)).cookie

const setup = (body: object, ip?: string) =>
  call('POST', '/api/setup', {
    ip,
    body: {
      companyName: 'Acme',
      country: 'CZ',
      locale: 'de',
      name: 'Ada Founder',
      email: at('founder'),
      password: PASSWORD,
      ...body,
    },
  })
const invite = (actor: Actor, email: string, roles: Role[] = ['employee']) =>
  as(actor, 'POST', '/api/invitations', { email, roles })
const setRoles = (actor: Actor, memberId: string, roles: Role[]) =>
  as(actor, 'PATCH', `/api/members/${memberId}`, { roles })
const setEmergencyAccess = (actor: Actor, memberId: string, emergencyAccess: boolean) =>
  as(actor, 'PATCH', `/api/members/${memberId}`, { emergencyAccess })
const removeMember = (actor: Actor, memberId: string) => as(actor, 'DELETE', `/api/members/${memberId}`)

const linkTo = (companyId: string, secret: string) =>
  `https://reimbear.example/invitation#company=${companyId}&token=${secret}`

function readLink(link: string): { companyId: string; token: string } {
  const fragment = new URLSearchParams(new URL(link).hash.slice(1))
  return { companyId: fragment.get('company') ?? '', token: fragment.get('token') ?? '' }
}

function accept(link: string, email: string, extra: { ip?: string; cookie?: string; [field: string]: unknown } = {}) {
  const { ip, cookie, ...fields } = extra
  return call('POST', '/api/invitations/accept', { ip, cookie, body: { ...readLink(link), email, ...fields } })
}
const inspect = (link: string) => call('POST', '/api/invitations/inspect', { body: readLink(link) })

/** The text of the latest invitation to an address, once it has arrived. */
async function invitationTextFor(email: string): Promise<string> {
  const queued = (await queuedEmails(superDb, 'invitation')).filter((message) => message.to === email).at(-1)
  if (!queued) throw new Error(`No invitation for ${email}`)
  const text = () => server.mailbox.latestTextFor(email).catch(() => '')
  await expect.poll(text).toContain(queued.data.link)
  return text()
}

const linkFor = async (email: string) => /https:\S+/.exec(await invitationTextFor(email))?.[0] ?? ''

const queuedTo = (template: EmailTemplate) => queuedToIn(superDb, template)
const rawRows = (table: string) => rawRowsOf(superDb, table)
const lastAction = async (companyId: string) => (await actionsOf(superDb, companyId)).at(-1)

const memberRow = async (memberId: string) => {
  const [row] = await superDb.select().from(membership).where(eq(membership.id, memberId))
  return row
}
const rolesOf = async (memberId: string) => (await memberRow(memberId))?.roles
const accountOf = async (email: string) => {
  const [row] = await superDb.select().from(authUser).where(eq(authUser.emailNormalized, email))
  return row
}
const activeMembersWith = async (email: string) => {
  const active = await superDb
    .select({ id: membership.id })
    .from(membership)
    .innerJoin(authUser, eq(authUser.id, membership.userId))
    .where(and(eq(authUser.emailNormalized, email), isNull(membership.removedAt)))
  return active.length
}
const activeAdmins = (companyId: string) =>
  superDb.$count(
    membership,
    and(eq(membership.companyId, companyId), isNull(membership.removedAt), sql`'admin' = any (${membership.roles})`),
  )

/** The administrator of every test, and a second one. */
const twoAdmins = async () => [admin, await seedActor(company.id, 'second', ['admin'])] as const

/** The administrator of a company that has all it needs to require single sign-on, or all but one thing. */
async function ssoCompany(
  name: string,
  lacks?: 'tested' | 'emergencyAccess' | 'password' | 'secondFactor',
): Promise<Actor> {
  const { id } = await seedCompany(superDb, { name })
  await seedProvider(superDb, id, { tested: lacks !== 'tested', verifiedDomain: `${name}.companies.test` })
  return seedActor(id, name, ['admin'], {
    emergencyAccess: lacks !== 'emergencyAccess',
    secondFactor: lacks !== 'secondFactor',
    ...(lacks === 'password' ? {} : { password: PASSWORD }),
  })
}

test('setup needs the token and works once', async () => {
  await empty()
  expect((await call('GET', '/api/setup')).json()).toEqual({ setupNeeded: true, signups: 'closed' })
  expect((await setup({ token: 'wrong' })).statusCode).toBe(403)
  const done = await setup({ token })
  expect([done.statusCode, done.json()]).toEqual([201, { companyId: expect.any(String), next: 'second-factor-setup' }])
  expect((await setup({ token })).statusCode).toBe(409)
  expect((await call('GET', '/api/setup')).json()).toEqual({ setupNeeded: false, signups: 'closed' })

  const { companyId } = done.json()
  expect(await accountOf(at('founder'))).toMatchObject({ locale: 'de', emailVerifiedAt: expect.any(Date) })
  expect(await superDb.select().from(membership)).toMatchObject([
    { companyId, roles: ['admin'], emergencyAccess: true, origin: 'founder' },
  ])
  expect(await superDb.select().from(companySettings)).toEqual([
    {
      ...{ companyId, country: 'CZ', currency: 'CZK', locale: 'de', ssoRequired: false },
      ...{ timeZone: 'Europe/Prague', timeZoneChanged: false, distanceUnit: 'km', taxMode: 'rates' },
    },
  ])
  expect(await actionsOf(superDb, companyId)).toEqual(['company.created'])
  // The session still owes the second factor.
  const cookie = `${done.cookies[0]?.name}=${done.cookies[0]?.value}`
  const companies = await call('GET', '/api/companies', { cookie })
  expect([companies.statusCode, companies.json()]).toEqual([403, { code: 'SECOND_FACTOR_SETUP_REQUIRED' }])
})

test('of several setups at once, one makes a company', async () => {
  await empty()
  const people = ['one', 'two', 'three'].map((name) => ({ token, email: at(name) }))
  const answers = await Promise.all(people.map((person) => setup(person)))
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409, 409])
  expect(await superDb.$count(authUser)).toBe(1)
})

test('setup refuses what it could not use, and makes nothing', async () => {
  await empty()
  expect((await setup({ token, password: 'too short' })).json()).toEqual({ code: 'WEAK_PASSWORD' })
  for (const wrong of [
    { companyName: 'See https://evil.test' },
    { name: ' ' },
    { email: 'nobody' },
    { country: 'UK' },
    { admin: true },
  ]) {
    const answer = await setup({ token, ...wrong }, '203.0.113.7')
    expect([answer.statusCode, answer.json()], JSON.stringify(wrong)).toEqual([400, { code: 'INVALID_REQUEST' }])
  }
  await seedPerson(superDb, { email: at('founder'), password: 'the password of someone else' })
  const taken = await setup({ token })
  expect([taken.statusCode, taken.json(), taken.cookies]).toEqual([409, { code: 'ACCOUNT_EXISTS' }, []])
  expect((await call('GET', '/api/setup')).json().setupNeeded).toBe(true)
})

test('setup in a country without rules asks for what it cannot know, and names it', async () => {
  await empty()
  const inKenya = { token, country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi' }
  for (const [changes, code] of [
    [{ currency: undefined }, 'CURRENCY_REQUIRED'],
    [{ timeZone: undefined }, 'TIME_ZONE_REQUIRED'],
    [{ currency: 'ITL' }, 'UNKNOWN_CURRENCY'],
    [{ timeZone: 'Africa/Atlantis' }, 'UNKNOWN_TIME_ZONE'],
    [{ timeZone: 'africa/nairobi' }, 'UNKNOWN_TIME_ZONE'],
  ] as const) {
    const answer = await setup({ ...inKenya, ...changes }, `203.0.113.${40 + code.length}`)
    expect([answer.statusCode, answer.json()], JSON.stringify(changes)).toEqual([422, { code }])
  }
  const league = await setup({ ...inKenya, distanceUnit: 'league' }, '203.0.113.59')
  expect([league.statusCode, league.json()]).toEqual([400, { code: 'INVALID_REQUEST' }])
  expect((await call('GET', '/api/setup')).json().setupNeeded).toBe(true)
  expect(await superDb.$count(authUser)).toBe(0)

  expect((await setup(inKenya, '203.0.113.60')).statusCode).toBe(201)
  expect(await superDb.select().from(companySettings)).toMatchObject([
    { country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi', distanceUnit: 'km', taxMode: 'printed' },
  ])
})

test('an administrator changes the time zone and the unit of the company, and nobody its country or currency', async () => {
  const change = (actor: Actor, body: object) => as(actor, 'PATCH', '/api/companies/current/settings', body)
  const current = async () => (await as(employee, 'GET', '/api/companies/current')).json()
  expect((await change(admin, { timeZone: 'Asia/Tokyo', distanceUnit: 'mile' })).statusCode).toBe(200)
  expect(await current()).toMatchObject({ timeZone: 'Asia/Tokyo', distanceUnit: 'mile', locale: 'fr', country: 'CH' })
  // The zone that counts already, and the unit, again: no change and no event.
  await change(admin, { timeZone: 'Asia/Tokyo', distanceUnit: 'mile' })
  const events = await as(admin, 'GET', '/api/audit-events')
  expect(events.json().events).toMatchObject([
    { action: 'company.settings-changed', data: { timeZone: 'Asia/Tokyo', distanceUnit: 'mile' } },
  ])

  for (const timeZone of ['Mars/Olympus', 'Mars/Olympus+5', 'CH', 'GB', '']) {
    const answer = await change(admin, { timeZone })
    expect([answer.statusCode, answer.json()], timeZone).toEqual([422, { code: 'UNKNOWN_TIME_ZONE' }])
  }
  for (const body of [{}, { country: 'US' }, { currency: 'USD' }, { taxMode: 'printed' }, { timeZone: null }]) {
    expect((await change(admin, body)).statusCode, JSON.stringify(body)).toBe(400)
  }
  expect((await change(employee, { timeZone: 'Asia/Tokyo' })).statusCode).toBe(403)
  expect(await current()).toMatchObject({ country: 'CH', currency: 'CHF', timeZone: 'Asia/Tokyo', taxMode: 'rates' })
})

test('wrong setup tokens are limited for one address, and hold up nobody else', async () => {
  await empty()
  const guess = () => setup({ token: 'wrong' }, '203.0.113.20')
  for (let attempt = 1; attempt <= 5; attempt++) expect((await guess()).statusCode).toBe(403)
  expect((await guess()).json()).toEqual({ code: 'RATE_LIMITED', retryAfter: expect.any(Number) })
  expect((await setup({ token }, '203.0.113.21')).statusCode).toBe(201)
})

test('a person sees their companies, and with a session of a provider only the company of that provider', async () => {
  const other = await seedCompany(superDb, { name: 'Bravo' })
  const former = await seedCompany(superDb, { name: 'Former' })
  await seedMember(superDb, other.id, admin.userId, ['employee', 'manager'])
  await seedMember(superDb, former.id, admin.userId, ['employee'], { removed: true })
  const acme = { id: company.id, name: 'Acme', roles: ['admin'], ssoRequired: false }
  expect((await call('GET', '/api/companies', { cookie: admin.cookie })).json()).toEqual({
    companies: [acme, { id: other.id, name: 'Bravo', roles: ['employee', 'manager'], ssoRequired: false }],
  })
  const provider = await seedProvider(superDb, company.id)
  const sso = { providerId: provider.id, companyId: company.id }
  const { cookie } = await seedSession(superDb, admin.userId, 'oidc', { sso })
  expect((await call('GET', '/api/companies', { cookie })).json()).toEqual({ companies: [acme] })
})

test('a member reads the company, and an administrator renames it and changes its language', async () => {
  const current = async () => (await as(employee, 'GET', '/api/companies/current')).json()
  const before = {
    id: company.id,
    name: 'Acme',
    country: 'CH',
    currency: 'CHF',
    timeZone: 'Europe/Zurich',
    distanceUnit: 'km',
    taxMode: 'rates',
    locale: 'fr',
    ssoRequired: false,
    memberId: employee.memberId,
    roles: ['employee'],
  }
  expect(await current()).toEqual(before)
  expect((await as(admin, 'PATCH', '/api/companies/current', { name: ' Acme Ltd ' })).statusCode).toBe(200)
  expect((await as(admin, 'PATCH', '/api/companies/current/settings', { locale: 'it' })).statusCode).toBe(200)
  expect(await current()).toEqual({ ...before, name: 'Acme Ltd', locale: 'it' })
  // The same values again change nothing, so they are no event.
  await as(admin, 'PATCH', '/api/companies/current', { name: 'Acme Ltd', ssoRequired: false })
  await as(admin, 'PATCH', '/api/companies/current/settings', { locale: 'it' })
  expect(await actionsOf(superDb, company.id)).toEqual(['company.renamed', 'company.settings-changed'])

  const wrong = await as(admin, 'PATCH', '/api/companies/current', { name: 'a\u202eb' })
  expect([wrong.statusCode, wrong.json()]).toEqual([400, { code: 'INVALID_REQUEST' }])
  expect((await as(employee, 'PATCH', '/api/companies/current', { name: 'Mine' })).statusCode).toBe(403)
})

test('a company cannot be created while sign-ups are closed', async () => {
  const answer = await call('POST', '/api/companies', {
    cookie: admin.cookie,
    body: { name: 'Bravo', country: 'FR', locale: 'fr' },
  })
  expect([answer.statusCode, answer.json()]).toEqual([404, { code: 'NOT_FOUND' }])
})

test('with sign-ups open, a person creates at most five companies a day', async () => {
  const create = (name = 'Bravo') =>
    openServer.call('POST', '/api/companies', {
      cookie: employee.cookie,
      body: { name, country: 'SE', locale: 'en' },
    })
  expect((await create('://')).json()).toEqual({ code: 'INVALID_REQUEST' })
  const created = await create()
  expect(created.statusCode).toBe(201)
  const { id } = created.json()
  expect(await superDb.select().from(membership).where(eq(membership.companyId, id))).toMatchObject([
    { userId: employee.userId, roles: ['admin'], emergencyAccess: true, origin: 'founder' },
  ])
  expect(await actionsOf(superDb, id)).toEqual(['company.created'])
  const current = await openServer.call('GET', '/api/companies/current', { cookie: employee.cookie, company: id })
  expect(current.json()).toMatchObject({ name: 'Bravo', country: 'SE', currency: 'SEK', locale: 'en' })

  for (let count = 2; count <= 5; count++) expect((await create()).statusCode).toBe(201)
  const sixth = await create()
  expect([sixth.statusCode, sixth.json()]).toEqual([429, { code: 'RATE_LIMITED', retryAfter: expect.any(Number) }])
})

test('SSO cannot become mandatory without a successful test and an emergency administrator', async () => {
  const requireSsoAs = (actor: Actor) => as(actor, 'PATCH', '/api/companies/current', { ssoRequired: true })
  expect((await requireSsoAs(await ssoCompany('untested', 'tested'))).json().code).toBe('SSO_NOT_TESTED')
  for (const lacks of ['emergencyAccess', 'password', 'secondFactor'] as const) {
    const answer = await requireSsoAs(await ssoCompany(lacks.toLowerCase(), lacks))
    expect([answer.statusCode, answer.json()], lacks).toEqual([409, { code: 'EMERGENCY_ADMIN_REQUIRED' }])
  }
  expect(await queuedTo('alert-sso-changed')).toEqual([])
  const ready = await ssoCompany('ready')
  expect((await requireSsoAs(ready)).statusCode).toBe(200)
  expect([await lastAction(ready.companyId), await queuedTo('alert-sso-changed')]).toEqual([
    'sso.required-changed',
    [ready.email],
  ])
})

test('what the database refuses at commit is a refusal with its code', async () => {
  const ready = await ssoCompany('ready')
  // The provider loses its test after the service has looked, and before the commit.
  vi.spyOn(server.deps.audit, 'recordEvent').mockImplementationOnce(async (tx) => {
    await tx.execute(sql`update auth.sso_provider set tested_version = null`)
  })
  const answer = await as(ready, 'PATCH', '/api/companies/current', { ssoRequired: true })
  expect([answer.statusCode, answer.json()]).toEqual([409, { code: 'SSO_NOT_TESTED' }])
})

test('the members are listed with what an administrator needs to know of them', async () => {
  const strong = await seedActor(company.id, 'strong', ['admin'], {
    emergencyAccess: true,
    password: PASSWORD,
    secondFactor: true,
  })
  const gone = await seedPerson(superDb, { email: at('gone') })
  await seedMember(superDb, company.id, gone.id, ['employee'], { removed: true })
  const { members } = (await as(admin, 'GET', '/api/members')).json()
  expect(members.map((member: { name: string }) => member.name)).toEqual(['admin', 'employee', 'strong'])
  expect(members[2]).toEqual({
    id: strong.memberId,
    userId: strong.userId,
    name: 'strong',
    email: strong.email,
    roles: ['admin'],
    emergencyAccess: true,
    origin: 'invitation',
    hasSecondFactor: true,
    hasPassword: true,
    joinedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
  })
  expect(members[1]).toMatchObject({ hasSecondFactor: false, hasPassword: false, emergencyAccess: false })
})

test('the last administrator stays', async () => {
  expect((await setRoles(admin, admin.memberId, ['employee'])).json().code).toBe('LAST_ADMIN')
  expect((await removeMember(admin, admin.memberId)).json().code).toBe('LAST_ADMIN')
  expect(await rolesOf(admin.memberId)).toEqual(['admin'])
})

test('two administrators removing each other through the routes', async () => {
  const [first, second] = await twoAdmins()
  let removing: ReturnType<typeof removeMember>[] = []
  // The company is held until both requests have passed the guard: later, it would refuse one of the two by itself.
  await superDb.transaction(async (tx) => {
    await lockCompany(tx, company.id)
    removing = [removeMember(first, second.memberId), removeMember(second, first.memberId)]
    await untilWaiting(superDb, 2)
  })
  const answers = await Promise.all(removing)
  // The second one is no longer a member when its turn comes.
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 404])
  expect(await activeAdmins(company.id)).toBe(1)
})

test.each([
  { loss: 'the role', refused: [403, '{"code":"FORBIDDEN"}'], action: 'member.roles-changed' },
  { loss: 'the membership', refused: [404, '{"code":"NOT_FOUND"}'], action: 'member.removed' },
])('an administrator who loses $loss changes nothing with requests that were already let in', async (expected) => {
  const [first, second] = await twoAdmins()
  const pending = await seedInvitation(superDb, company.id, at('pending'), ['employee'])
  const invitations = await rawRows('auth.invitation')

  let losing: ReturnType<typeof call> | undefined
  let late: ReturnType<typeof call>[] = []
  // The company is held until every request has passed the guard. The one that takes the rights away is first in line.
  await superDb.transaction(async (tx) => {
    await lockCompany(tx, company.id)
    losing =
      expected.action === 'member.removed'
        ? removeMember(first, second.memberId)
        : setRoles(first, second.memberId, ['employee'])
    await untilWaiting(superDb, 1)
    late = [
      setRoles(second, second.memberId, ['admin']),
      setRoles(second, employee.memberId, ['admin']),
      removeMember(second, first.memberId),
      invite(second, at('accomplice'), ['admin']),
      as(second, 'POST', `/api/invitations/${pending.id}/resend`),
      as(second, 'DELETE', `/api/invitations/${pending.id}`),
      as(second, 'PATCH', '/api/companies/current', { name: 'Mine' }),
    ]
    await untilWaiting(superDb, 1 + late.length)
  })
  expect((await losing)?.statusCode).toBeLessThan(300)
  const answers = await Promise.all(late)
  expect(answers.map((answer) => [answer.statusCode, answer.body])).toEqual(late.map(() => expected.refused))

  expect(await activeAdmins(company.id)).toBe(1)
  expect(await rolesOf(employee.memberId)).toEqual(['employee'])
  expect(await rawRows('auth.invitation')).toEqual(invitations)
  expect(await superDb.select({ name: authCompany.name }).from(authCompany)).toEqual([{ name: 'Acme' }])
  expect(await actionsOf(superDb, company.id)).toEqual([expected.action])
})

test.each([
  { loss: 'the role', values: { roles: ['employee' as const] }, refused: [403, { code: 'FORBIDDEN' }] },
  { loss: 'the membership', values: { removedAt: new Date() }, refused: [404, { code: 'NOT_FOUND' }] },
])('an administrator who loses $loss meanwhile does not change the language', async ({ values, refused }) => {
  const [, second] = await twoAdmins()
  let late: ReturnType<typeof call> | undefined
  await superDb.transaction(async (tx) => {
    await tx.select().from(companySettings).where(eq(companySettings.companyId, company.id)).for('update')
    late = as(second, 'PATCH', '/api/companies/current/settings', { locale: 'de' })
    await untilWaiting(superDb, 1)
    await tx.update(membership).set(values).where(eq(membership.id, second.memberId))
  })
  const answer = await late
  expect([answer?.statusCode, answer?.json()]).toEqual(refused)
  expect(await superDb.select({ locale: companySettings.locale }).from(companySettings)).toEqual([{ locale: 'fr' }])
  expect(await actionsOf(superDb, company.id)).toEqual([])
})

test('a member of A cannot act on a member of B', async () => {
  const other = await seedCompany(superDb, { name: 'Bravo' })
  const stranger = await seedActor(other.id, 'stranger', ['employee'])
  expect((await setRoles(admin, stranger.memberId, ['admin'])).statusCode).toBe(404)
  expect((await removeMember(admin, stranger.memberId)).statusCode).toBe(404)
  expect(await memberRow(stranger.memberId)).toMatchObject({ roles: ['employee'], removedAt: null })
})

test('a role change and its event commit together', async () => {
  vi.spyOn(server.deps.audit, 'recordEvent').mockRejectedValueOnce(new Error('the log is down'))
  expect((await setRoles(admin, employee.memberId, ['manager'])).statusCode).toBe(500)
  expect(await rolesOf(employee.memberId)).toEqual(['employee'])
  expect((await setRoles(admin, employee.memberId, ['manager', 'admin'])).statusCode).toBe(200)
  expect([await lastAction(company.id), await queuedTo('alert-admin-added')]).toEqual([
    'member.roles-changed',
    [admin.email, employee.email],
  ])
  // The same roles again are no change.
  expect((await setRoles(admin, employee.memberId, ['admin', 'manager'])).statusCode).toBe(200)
  expect(await actionsOf(superDb, company.id)).toEqual(['member.roles-changed'])
})

test('an administrator who loses the role is told, and so are the others', async () => {
  const [first, second] = await twoAdmins()
  await setRoles(first, second.memberId, ['employee'])
  expect(await queuedTo('alert-admin-removed')).toEqual([first.email, second.email].sort())
})

test('an administrator who is removed is told, and so are the others', async () => {
  const [first, second] = await twoAdmins()
  expect((await removeMember(first, second.memberId)).statusCode).toBe(200)
  expect(await queuedTo('alert-admin-removed')).toEqual([first.email, second.email].sort())
  expect(await lastAction(company.id)).toBe('member.removed')
})

test.each([
  { loss: 'is removed', lose: (by: Actor, { memberId }: Actor) => removeMember(by, memberId), last: 'member.removed' },
  {
    loss: 'loses the role',
    lose: (by: Actor, { memberId }: Actor) => setRoles(by, memberId, ['manager']),
    last: 'member.roles-changed',
  },
])('the open invitations of an administrator who $loss are revoked, and the others are told', async (expected) => {
  const [first, second] = await twoAdmins()
  await invite(first, at('kept'))
  const over = await seedInvitation(superDb, company.id, at('over'), ['employee'], { expired: true })
  await superDb.update(invitation).set({ invitedBy: second.userId }).where(eq(invitation.id, over.id))
  await invite(second, at('accepted'))
  expect((await accept(await linkFor(at('accepted')), at('accepted'), newPerson)).statusCode).toBe(200)
  const sent = [
    (await invite(second, at('back-door'), ['admin'])).json().id,
    (await invite(second, at('colleague'))).json().id,
  ]
  const link = await linkFor(at('back-door'))
  // Another role beside the one of administrator takes nothing away.
  await setRoles(first, second.memberId, ['admin', 'accountant'])
  const pending = async () => {
    const { invitations } = (await as(first, 'GET', '/api/invitations')).json()
    return invitations.map(({ email }: { email: string }) => email)
  }
  expect(await pending()).toEqual([at('back-door'), at('colleague'), at('kept')])

  expect((await expected.lose(first, second)).statusCode).toBeLessThan(300)
  expect(await pending()).toEqual([at('kept')])
  expect((await accept(link, at('back-door'), newPerson)).json()).toEqual({ code: 'INVITATION_GONE' })
  const [last, ...events] = (await as(first, 'GET', '/api/audit-events?limit=3')).json().events
  expect(last).toMatchObject({ action: expected.last, targetId: second.memberId })
  const revoked = { action: 'invitation.revoked', actorId: first.userId, data: { invitedBy: second.userId } }
  expect(events).toHaveLength(2)
  for (const event of events) expect(event).toMatchObject(revoked)
  expect(events.map((event: { targetId: string }) => event.targetId).sort()).toEqual(sent.sort())
})

test('invitations are revoked together with the loss, or not at all', async () => {
  const [first, second] = await twoAdmins()
  await invite(second, at('invited'))
  // The invitation is revoked, and then the event of the removal cannot be written.
  const written = vi.spyOn(server.deps.audit, 'recordEvent')
  written.mockClear()
  written.mockImplementationOnce(async () => {}).mockRejectedValueOnce(new Error('the log is down'))
  expect((await removeMember(first, second.memberId)).statusCode).toBe(500)
  expect(written.mock.calls.map(([, { action }]) => action)).toEqual(['invitation.revoked', 'member.removed'])
  expect((await as(second, 'GET', '/api/invitations')).json().invitations).toHaveLength(1)
  expect(await actionsOf(superDb, company.id)).toEqual(['invitation.created'])
})

test('an administrator who accepts their own invitation while they are removed holds nothing up', async () => {
  const [first, second] = await twoAdmins()
  const { id, token: secret } = await seedInvitation(superDb, company.id, second.email, ['admin'])
  await superDb.update(invitation).set({ invitedBy: second.userId }).where(eq(invitation.id, id))
  let accepting: ReturnType<typeof accept> | undefined
  let removing: ReturnType<typeof removeMember> | undefined
  // The acceptance has taken the invitation, and waits for the account, when the removal starts.
  await superDb.transaction(async (tx) => {
    await tx.select().from(authUser).where(eq(authUser.id, second.userId)).for('update')
    accepting = accept(linkTo(company.id, secret), second.email, { cookie: second.cookie })
    await untilWaiting(superDb, 1)
    removing = removeMember(first, second.memberId)
    await untilWaiting(superDb, 2)
  })
  expect([(await accepting)?.statusCode, (await removing)?.statusCode]).toEqual([200, 200])
  expect(await activeMembersWith(second.email)).toBe(0)
})

test('emergency access is for an administrator with a password and a second factor', async () => {
  const give = async (memberId: string) => {
    const answer = await setEmergencyAccess(admin, memberId, true)
    return [answer.statusCode, answer.json()]
  }
  const refused = [422, { code: 'EMERGENCY_NEEDS_PASSWORD' }]
  const manager = await seedActor(company.id, 'manager', ['manager'], { password: PASSWORD, secondFactor: true })
  const unprotected = await seedActor(company.id, 'unprotected', ['admin'], { password: PASSWORD })
  const passwordless = await seedActor(company.id, 'passwordless', ['admin'], { secondFactor: true })
  const unconfirmed = await seedActor(company.id, 'unconfirmed', ['admin'], { password: PASSWORD, secondFactor: true })
  await superDb.update(totp).set({ confirmedAt: null }).where(eq(totp.userId, unconfirmed.userId))
  for (const { memberId } of [manager, unprotected, passwordless, unconfirmed]) {
    expect(await give(memberId)).toEqual(refused)
  }
  expect(await queuedTo('alert-sso-changed')).toEqual([])

  const strong = await seedActor(company.id, 'strong', ['admin'], { password: PASSWORD, secondFactor: true })
  expect(await give(strong.memberId)).toEqual([200, {}])
  expect(await memberRow(strong.memberId)).toMatchObject({ emergencyAccess: true })
  expect(await lastAction(company.id)).toBe('member.emergency-access-changed')
  expect(await queuedTo('alert-sso-changed')).toHaveLength(5)

  // The access goes with the role, and coming back does not give it again.
  await setRoles(admin, strong.memberId, ['employee'])
  await setRoles(admin, strong.memberId, ['admin'])
  expect(await memberRow(strong.memberId)).toMatchObject({ roles: ['admin'], emergencyAccess: false })
  expect(await actionsOf(superDb, company.id)).toEqual([
    'member.emergency-access-changed',
    'member.roles-changed',
    'member.emergency-access-changed',
    'member.roles-changed',
  ])
})

test('a company that requires SSO keeps an emergency administrator', async () => {
  const eve = await ssoCompany('ready')
  const second = await seedActor(eve.companyId, 'second', ['admin'], { password: PASSWORD, secondFactor: true })
  await requireSso(superDb, eve.companyId)
  const refusals = [
    await setEmergencyAccess(eve, eve.memberId, false),
    await setRoles(eve, eve.memberId, ['employee']),
    await removeMember(eve, eve.memberId),
  ]
  for (const refusal of refusals) {
    expect([refusal.statusCode, refusal.json()]).toEqual([409, { code: 'EMERGENCY_ADMIN_REQUIRED' }])
  }
  expect((await setEmergencyAccess(eve, second.memberId, true)).statusCode).toBe(200)
  expect((await setEmergencyAccess(eve, eve.memberId, false)).statusCode).toBe(200)
})

test('a member is changed only in what the route declares', async () => {
  const other = await seedPerson(superDb, { email: at('other') })
  const requests: [string, object][] = [
    [employee.memberId, { userId: other.id }],
    [employee.memberId, { roles: [] }],
    [employee.memberId, { roles: ['owner'] }],
    ['not-a-uuid', { roles: ['admin'] }],
    [`urn:uuid:${employee.memberId}`, { roles: ['admin'] }],
  ]
  for (const [id, body] of requests) {
    const answer = await as(admin, 'PATCH', `/api/members/${id}`, body)
    expect([answer.statusCode, answer.json()], id).toEqual([400, { code: 'INVALID_REQUEST' }])
  }
  expect(await memberRow(employee.memberId)).toMatchObject({ userId: employee.userId, roles: ['employee'] })
})

test('two administrators who change the same person do not undo what the other one did', async () => {
  const [first, second] = await twoAdmins()
  const change = async (actor: Actor, body: object) => {
    const answer = await as(actor, 'PATCH', `/api/members/${employee.memberId}`, body)
    return [answer.statusCode, answer.json()]
  }
  const changed = [409, { code: 'CHANGED_MEANWHILE' }]
  // Both pages show an employee.
  const expectedRoles = ['employee']
  expect(await change(first, { roles: ['employee', 'accountant'], expectedRoles })).toEqual([200, {}])
  expect(await change(second, { roles: ['employee', 'manager'], expectedRoles })).toEqual(changed)
  expect(await rolesOf(employee.memberId)).toEqual(['employee', 'accountant'])
  expect(await actionsOf(superDb, company.id)).toEqual(['member.roles-changed'])

  // The order in which the roles are written says nothing.
  const seen = { expectedRoles: ['accountant', 'employee'] }
  expect(await change(second, { roles: ['employee', 'manager'], ...seen })).toEqual([200, {}])
  expect(await change(first, { emergencyAccess: false, ...seen })).toEqual(changed)
  expect(await change(first, { roles: ['employee'], expectedRoles: ['employee', 'owner'] })).toEqual([
    400,
    { code: 'INVALID_REQUEST' },
  ])

  // At the same moment, one of the two is first.
  const now = { expectedRoles: ['employee', 'manager'] }
  const both = await Promise.all([
    change(first, { roles: ['accountant'], ...now }),
    change(second, { roles: ['manager'], ...now }),
  ])
  expect(both.map(([status]) => status).sort()).toEqual([200, 409])
})

test('a removed member is out at once, and comes back with an invitation', async () => {
  expect((await setRoles(admin, employee.memberId, ['accountant'])).statusCode).toBe(200)
  expect((await removeMember(admin, employee.memberId)).statusCode).toBe(200)
  expect((await as(employee, 'GET', '/api/companies/current')).statusCode).toBe(404)
  expect((await removeMember(admin, employee.memberId)).statusCode).toBe(404)

  await invite(admin, employee.email, ['manager'])
  const back = await accept(await linkFor(employee.email), employee.email, { cookie: employee.cookie })
  expect([back.statusCode, back.json(), back.cookies]).toEqual([200, { next: null }, []])
  expect((await as(employee, 'GET', '/api/companies/current')).json()).toMatchObject({
    memberId: employee.memberId,
    roles: ['manager'],
  })
})

test('an employee cannot invite', async () => {
  expect((await invite(employee, at('x'))).statusCode).toBe(403)
})

test('an invitation works once, for its own address, and its token is nowhere but in the email', async () => {
  const created = await invite(admin, at('x'))
  const link = await linkFor(at('x'))
  const secret = readLink(link).token
  expect(secret).toMatch(/^[\w-]{43}$/)
  expect(link).toBe(linkTo(company.id, secret))
  expect(JSON.stringify([created.json(), await rawRows('auth.invitation')])).not.toContain(secret)
  expect((await accept(link, at('other'))).json()).toEqual({ code: 'INVITATION_FOR_ANOTHER_ADDRESS' })
  expect((await accept(link, at('x'))).json()).toEqual({ code: 'NAME_AND_PASSWORD_REQUIRED' })
  expect((await accept(link, at('x'), { ...newPerson, password: 'short' })).json()).toEqual({ code: 'WEAK_PASSWORD' })
  expect((await accept(link, at('x'), { ...newPerson, name: 'http://x' })).json()).toEqual({ code: 'INVALID_REQUEST' })
  const accepted = await accept(link, at('x'), newPerson)
  expect([accepted.statusCode, accepted.json()]).toEqual([200, { next: 'second-factor-setup' }])
  expect(accepted.cookies).toHaveLength(1)
  expect((await accept(link, at('x'))).json()).toEqual({ code: 'INVITATION_GONE' })
  expect((await inspect(link)).statusCode).toBe(410)
  expect(await actionsOf(superDb, company.id)).toEqual(['invitation.created', 'invitation.accepted'])
})

test('twenty acceptances at once make one member', async () => {
  await invite(admin, at('race'))
  const link = await linkFor(at('race'))
  // One client each: the limit of the route is per client.
  const from = (index: number) => ({ ...newPerson, ip: `203.0.113.${100 + index}` })
  const answers = await Promise.all(Array.from({ length: 20 }, (_, index) => accept(link, at('race'), from(index))))
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, ...Array(19).fill(410)])
  expect(await activeMembersWith(at('race'))).toBe(1)
})

test.each([{ expired: true }, { revoked: true }])('an invitation that is over opens nothing: %o', async (over) => {
  const { token: secret } = await seedInvitation(superDb, company.id, at('late'), ['admin'], over)
  const link = linkTo(company.id, secret)
  const answers = [await accept(link, at('late'), newPerson), await inspect(link)]
  for (const answer of answers) expect([answer.statusCode, answer.json()]).toEqual([410, { code: 'INVITATION_GONE' }])
  expect(await accountOf(at('late'))).toBeUndefined()
})

test('an invitation is not found under another company', async () => {
  const other = await seedCompany(superDb, { name: 'Bravo' })
  const { token: secret } = await seedInvitation(superDb, company.id, at('late'), ['admin'])
  for (const id of [other.id, randomUUID()]) {
    expect((await accept(linkTo(id, secret), at('late'), newPerson)).statusCode).toBe(410)
  }
})

test('for an address that has an account, only a full session of that person accepts', async () => {
  const member = await seedPerson(superDb, { email: at('member'), locale: 'it', secondFactor: true })
  const other = await seedCompany(superDb, { name: 'Bravo' })
  const sessionFrom = async (companyId: string) => {
    const provider = await seedProvider(superDb, companyId)
    const { cookie } = await seedSession(superDb, member.id, 'saml', { sso: { providerId: provider.id, companyId } })
    return cookie
  }
  const { token: secret } = await seedInvitation(superDb, company.id, at('member'), ['employee'])
  const link = linkTo(company.id, secret)
  const attempt = async (cookie?: string) => {
    const answer = await accept(link, at('member'), { ...newPerson, locale: 'de', ...(cookie ? { cookie } : {}) })
    return [answer.statusCode, answer.json().code]
  }
  expect((await inspect(link)).json()).toEqual({
    companyName: 'Acme',
    email: at('member'),
    accountExists: true,
    needsPassword: true,
    team: null,
    approver: null,
  })
  expect(await attempt()).toEqual([401, 'SIGN_IN_REQUIRED'])
  expect(await attempt(await signedIn(member, 'password'))).toEqual([401, 'SIGN_IN_REQUIRED'])
  expect(await attempt(employee.cookie)).toEqual([403, 'INVITATION_FOR_ANOTHER_ADDRESS'])
  expect(await attempt(await sessionFrom(other.id))).toEqual([403, 'SSO_SESSION_OTHER_COMPANY'])
  expect(await activeMembersWith(at('member'))).toBe(0)

  // The company is the same, however its id is written.
  const upperCase = linkTo(company.id.toUpperCase(), secret)
  const accepted = await accept(upperCase, at('member').toUpperCase(), {
    cookie: await sessionFrom(company.id),
    locale: 'de',
  })
  expect([accepted.statusCode, accepted.json()]).toEqual([200, { next: null }])
  expect(await accountOf(at('member'))).toMatchObject({ id: member.id, locale: 'it', name: 'Someone' })
})

test('whoever typed the address of someone else gains nothing when that person is invited', async () => {
  const stranger = await seedPerson(superDb, { email: at('nora'), password: PASSWORD, verified: false })
  const cookie = await signedIn(stranger)
  await invite(admin, at('nora'))
  const link = await linkFor(at('nora'))
  expect((await inspect(link)).json()).toMatchObject({ accountExists: false })
  expect((await call('GET', '/api/companies', { cookie })).statusCode).toBe(200)
  expect((await accept(link, at('nora'), newPerson)).statusCode).toBe(200)
  expect((await call('GET', '/api/companies', { cookie })).statusCode).toBe(401)
  expect((await accountOf(at('nora')))?.id).not.toBe(stranger.id)
})

test('a new person keeps the language that they were reading, else has that of the company', async () => {
  for (const [name, extra, locale] of [
    ['reads-german', { locale: 'de' }, 'de'],
    ['reads-unknown', {}, 'fr'],
  ] as const) {
    const { token: secret } = await seedInvitation(superDb, company.id, at(name), ['employee'])
    expect((await accept(linkTo(company.id, secret), at(name), { ...newPerson, ...extra })).statusCode).toBe(200)
    expect(await accountOf(at(name))).toMatchObject({ locale })
  }
})

test('an invitation is written in the language of the person, else in that of the company', async () => {
  await seedPerson(superDb, { email: at('italian'), locale: 'it' })
  await invite(admin, at('italian'))
  expect(await invitationTextFor(at('italian'))).toContain('Buongiorno')
  await invite(admin, at('new-french'))
  const french = await invitationTextFor(at('new-french'))
  expect(french).toContain('admin vous invite à rejoindre Acme')
  await as(admin, 'PATCH', '/api/companies/current/settings', { locale: 'de' })
  await invite(admin, at('new-german'))
  expect(await invitationTextFor(at('new-german'))).toContain('Guten Tag')
})

test('the pending invitations are listed, and a second one for an address replaces the first', async () => {
  await seedInvitation(superDb, company.id, at('expired'), ['employee'], { expired: true })
  const first = (await invite(admin, at('twice'))).json().id
  const second = (await invite(admin, at('TWICE'), ['accountant'])).json().id
  expect(second).not.toBe(first)
  expect((await as(admin, 'GET', '/api/invitations')).json()).toEqual({
    invitations: [
      {
        id: second,
        email: at('twice'),
        roles: ['accountant'],
        teamId: null,
        expiresAt: expect.stringMatching(/Z$/),
        invitedBy: 'admin',
      },
    ],
  })
  // One that expired still holds the address in the database, and gives way as well.
  expect((await invite(admin, at('expired'))).statusCode).toBe(201)
})

test('several invitations of one address at once leave one', async () => {
  const answers = await Promise.all(Array.from({ length: 3 }, () => invite(admin, at('crowd'))))
  expect(answers.map((answer) => answer.statusCode)).toEqual(Array(3).fill(201))
  expect((await as(admin, 'GET', '/api/invitations')).json().invitations).toHaveLength(1)
})

test('a member cannot be invited, and an address must be one', async () => {
  expect((await invite(admin, employee.email.toUpperCase())).json()).toEqual({ code: 'ALREADY_A_MEMBER' })
  expect((await invite(admin, 'nobody')).json()).toEqual({ code: 'INVALID_REQUEST' })
  expect(await superDb.$count(invitation)).toBe(0)
})

const limited = [429, { code: 'RATE_LIMITED', retryAfter: expect.any(Number) }]

/** Another company, with an administrator of its own. */
const seedOther = async (name: string) =>
  seedActor((await seedCompany(superDb, { name })).id, `admin-of-${name}`, ['admin'])

test('a company invites an address at most three times a day, which changes nothing for another company', async () => {
  const stranger = await seedOther('bravo')
  const { id } = (await invite(admin, at('target'))).json()
  expect((await as(admin, 'POST', `/api/invitations/${id}/resend`)).statusCode).toBe(204)
  expect((await invite(admin, at('target'))).statusCode).toBe(201)
  const refuseAdmin = async () => {
    const [{ id: pending }] = (await as(admin, 'GET', '/api/invitations')).json().invitations
    for (const refused of [
      await invite(admin, at('TARGET')),
      await as(admin, 'POST', `/api/invitations/${pending}/resend`),
    ]) {
      expect([refused.statusCode, refused.json()]).toEqual(limited)
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(80_000)
    }
  }
  await refuseAdmin()
  for (let sent = 0; sent < 3; sent++) expect((await invite(stranger, at('target'))).statusCode).toBe(201)
  await refuseAdmin()
  expect(await queuedTo('invitation')).toEqual(Array(6).fill(at('target')))
  // The one that was sent last still works, and the others are invited as before.
  expect((await as(admin, 'GET', '/api/invitations')).json().invitations).toHaveLength(1)
  expect((await invite(admin, at('other'))).statusCode).toBe(201)
})

test('an address gets at most ten invitations a day from all companies, and only the log tells', async () => {
  const notSent = () => logged.filter((line) => line.includes('invitation'))
  const [bravo, charlie, delta, echo] = await Promise.all(['bravo', 'charlie', 'delta', 'echo'].map(seedOther))
  if (!bravo || !charlie || !delta || !echo) throw new Error('A company is missing')
  for (const actor of [admin, bravo, charlie]) {
    for (let sent = 0; sent < 3; sent++) expect((await invite(actor, at('popular'))).statusCode).toBe(201)
  }
  // An invitation that is refused gives back what it took of the ten.
  await seedMember(superDb, echo.companyId, (await seedPerson(superDb, { email: at('popular') })).id, ['employee'])
  expect((await invite(echo, at('popular'))).json()).toEqual({ code: 'ALREADY_A_MEMBER' })
  expect((await invite(delta, at('popular'))).statusCode).toBe(201)
  expect(await queuedTo('invitation')).toHaveLength(10)
  expect(notSent()).toEqual([])

  const eleventh = await invite(delta, at('popular'))
  expect([eleventh.statusCode, eleventh.json()]).toEqual([201, { id: expect.any(String) }])
  const { id } = eleventh.json()
  const listed = (await as(delta, 'GET', '/api/invitations')).json().invitations
  expect(listed).toEqual([expect.objectContaining({ id, email: at('popular') })])
  expect((await as(delta, 'POST', `/api/invitations/${id}/resend`)).statusCode).toBe(204)
  expect(await actionsOf(superDb, delta.companyId)).toEqual([
    'invitation.created',
    'invitation.created',
    'invitation.resent',
  ])
  expect(await queuedTo('invitation')).toHaveLength(10)
  expect(notSent()).toHaveLength(2)
  expect(logged.join('')).not.toContain('popular')

  // Its own limit is still told, and another address still gets its email.
  expect((await invite(delta, at('popular'))).statusCode).toBe(429)
  expect((await invite(delta, at('unknown'))).statusCode).toBe(201)
  expect(await queuedTo('invitation')).toHaveLength(11)
})

test('a company sends at most fifty invitations a day', async () => {
  const stranger = await seedActor((await seedCompany(superDb, { name: 'Bravo' })).id, 'stranger', ['admin'])
  const { id } = (await invite(admin, at('first'))).json()
  for (let count = 2; count <= 50; count++) expect((await invite(admin, at(`number-${count}`))).statusCode).toBe(201)
  for (const refused of [
    await invite(admin, at('number-51')),
    await as(admin, 'POST', `/api/invitations/${id}/resend`),
  ]) {
    expect([refused.statusCode, refused.json()]).toEqual(limited)
  }
  expect((await invite(stranger, at('number-51'))).statusCode).toBe(201)
})

test('an invitation that is refused sends nothing, and counts for nothing', async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    expect((await invite(admin, employee.email)).json()).toEqual({ code: 'ALREADY_A_MEMBER' })
  }
  const unknown = `/api/invitations/${randomUUID()}/resend`
  expect((await as(admin, 'POST', unknown)).statusCode).toBe(404)
  await removeMember(admin, employee.memberId)
  for (let sent = 0; sent < 3; sent++) expect((await invite(admin, employee.email)).statusCode).toBe(201)
  // A company at its limit does not use up the attempts of an address either.
  const rule = { name: 'invitations:company', max: 50, windowSeconds: 86_400 }
  while ((await server.deps.limiter.hit(rule, company.id)).allowed);
  const stranger = await seedActor((await seedCompany(superDb, { name: 'Bravo' })).id, 'stranger', ['admin'])
  for (let attempt = 0; attempt < 5; attempt++) expect((await invite(admin, at('spared'))).statusCode).toBe(429)
  expect((await invite(stranger, at('spared'))).statusCode).toBe(201)
})

test('a company has at most 1,000 pending invitations', async () => {
  await superDb.execute(sql`
    insert into auth.invitation (company_id, email_normalized, roles, token_hash, locale, expires_at)
    select ${company.id}, 'person' || n || '@companies.test', '{employee}', sha256(n::text::bytea), 'en',
      now() + interval '1 day'
    from generate_series(1, 1000) as n`)
  const refused = await invite(admin, at('one-more'))
  expect([refused.statusCode, refused.json()]).toEqual([409, { code: 'TOO_MANY_INVITATIONS' }])
  // One that takes the place of another does not add to them.
  expect((await invite(admin, at('person1'))).statusCode).toBe(201)
})

test('an invitation is sent again with a new link, and cancelled, only by its own company', async () => {
  const other = await seedCompany(superDb, { name: 'Bravo' })
  const stranger = await seedActor(other.id, 'stranger', ['admin'])
  const { id } = (await invite(admin, at('again'))).json()
  const firstLink = await linkFor(at('again'))
  const resend = (actor: Actor) => as(actor, 'POST', `/api/invitations/${id}/resend`)
  const cancel = (actor: Actor) => as(actor, 'DELETE', `/api/invitations/${id}`)
  expect([(await resend(stranger)).statusCode, (await cancel(stranger)).statusCode]).toEqual([404, 404])
  expect((await inspect(firstLink)).json()).toEqual({
    companyName: 'Acme',
    email: at('again'),
    accountExists: false,
    needsPassword: false,
    team: null,
    approver: null,
  })

  await superDb.update(invitation).set({ expiresAt: sql`now() + interval '1 hour'` })
  expect((await resend(admin)).statusCode).toBe(204)
  const secondLink = await linkFor(at('again'))
  expect([(await inspect(firstLink)).statusCode, (await inspect(secondLink)).statusCode]).toEqual([410, 200])
  const [row] = await superDb.select().from(invitation)
  expect((row?.expiresAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(6.9 * 86_400_000)

  expect((await cancel(admin)).statusCode).toBe(204)
  expect((await inspect(secondLink)).statusCode).toBe(410)
  expect([(await cancel(admin)).statusCode, (await resend(admin)).statusCode]).toEqual([404, 404])
  expect(await actionsOf(superDb, company.id)).toEqual([
    'invitation.created',
    'invitation.resent',
    'invitation.revoked',
  ])
})

test('the activity log names people and things as they are now, newest first, a page at a time', async () => {
  const { id } = (await invite(admin, at('listed'), ['manager'])).json()
  await setRoles(admin, employee.memberId, ['manager'])
  await as(admin, 'PATCH', '/api/companies/current', { name: 'Acme Ltd' })
  await superDb.update(authUser).set({ name: 'Renamed' }).where(eq(authUser.id, employee.userId))
  const read = async (query = '') => (await as(admin, 'GET', `/api/audit-events${query}`)).json().events

  const events = await read()
  const byAdmin = {
    occurredAt: expect.stringMatching(/Z$/),
    actorId: admin.userId,
    actorName: 'admin',
    actorEmail: at('admin'),
    targetEmail: null,
  }
  expect(events).toEqual([
    { seq: 3, ...byAdmin, action: 'company.renamed', targetId: null, targetName: null, data: {} },
    {
      seq: 2,
      ...byAdmin,
      action: 'member.roles-changed',
      targetId: employee.memberId,
      targetName: 'Renamed',
      targetEmail: at('employee'),
      data: { userId: employee.userId, previousRoles: ['employee'], roles: ['manager'] },
    },
    {
      seq: 1,
      ...byAdmin,
      action: 'invitation.created',
      targetId: id,
      targetName: at('listed'),
      data: { roles: ['manager'] },
    },
  ])
  expect(await read('?limit=1')).toEqual([events[0]])
  expect(await read('?before=3&limit=1')).toEqual([events[1]])
  expect(await read('?before=1')).toEqual([])
  for (const query of ['?limit=101', '?limit=0', '?before=x', '?company=1']) {
    expect((await as(admin, 'GET', `/api/audit-events${query}`)).statusCode, query).toBe(400)
  }
})

test('the activity log names a provider and a domain while they exist', async () => {
  const provider = await seedProvider(superDb, company.id, { verifiedDomain: 'named.companies.test' })
  const [domain] = await rawRows('auth.sso_domain')
  const { audit, authDb } = server.deps
  for (const targetId of [provider.id, String(domain?.id), 'gone']) {
    await withCompany(authDb, company.id, (tx) =>
      audit.recordEvent(tx, { companyId: company.id, actorId: null, action: 'test', targetId }),
    )
  }
  const { events } = (await as(admin, 'GET', '/api/audit-events')).json()
  expect(events.map((event: { targetName: string | null }) => event.targetName)).toEqual([
    null,
    'named.companies.test',
    'Acme SSO',
  ])
  expect(events[0]).toMatchObject({ actorId: null, actorName: null, actorEmail: null, targetEmail: null })
})

test('the activity log can be checked, and an employee reads none of it', async () => {
  const check = async () => (await as(admin, 'GET', '/api/audit-events/check')).json()
  await setRoles(admin, employee.memberId, ['employee', 'manager'])
  await as(admin, 'PATCH', '/api/companies/current/settings', { locale: 'en' })
  await invite(admin, at('checked'))
  await removeMember(admin, employee.memberId)
  expect(await actionsOf(superDb, company.id)).toHaveLength(4)
  expect(await check()).toEqual({ ok: true })
  await superDb.execute(sql`update app.audit_event set action = 'nothing' where seq = 2`)
  expect(await check()).toEqual({ ok: false, brokenAt: 2 })

  const reader = await seedActor(company.id, 'reader', ['employee', 'manager'])
  for (const url of ['/api/audit-events', '/api/audit-events/check']) {
    expect((await as(reader, 'GET', url)).statusCode).toBe(403)
  }
})
