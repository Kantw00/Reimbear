import { and, eq, sql } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'
import type { Access } from '../src/auth/access.ts'
import { isPasswordAllowed } from '../src/auth/guard.ts'
import { createDb } from '../src/db/client.ts'
import { auditEvent } from '../src/db/schema.ts'
import type { EmailTemplate } from '../src/jobs/email.ts'
import { seedAccess } from './support/access.ts'
import { queuedTo as readQueuedTo } from './support/identity.ts'
import { createTestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

const PROBED: Access[] = [
  'session:any',
  'session:pending',
  'session',
  'session:password',
  'member',
  'member.manage',
  'expense.create',
]

// Made here and not in a hook, because the table of refusals below names the companies.
const database = await createTestDatabase()
const superDb = createDb(database.superuserUrl)
const { companies, ada, eve, sessions, cookieOf } = await seedAccess(superDb)
const { A, B, C, D, E } = companies
const { call, stop } = await startTestServer(database, {
  beforeReady: (app) => {
    for (const access of PROBED) {
      // A colon starts a parameter in the pattern of a route, and two stand for one.
      const url = `/probe/${access.replaceAll(':', '::')}`
      app.route({ method: ['GET', 'POST'], url, config: { access }, handler: async () => ({ ok: true }) })
    }
    app.get('/api/probe/member', { config: { access: 'member' } }, async (request) => ({
      member: request.member,
      session: request.session?.id,
    }))
  },
})

afterAll(async () => {
  await stop()
  await superDb.$client.end()
  await database.drop()
})

const queuedTo = (template: EmailTemplate) => readQueuedTo(superDb, template)

const countEvents = (companyId: string, action: string) =>
  superDb.$count(auditEvent, and(eq(auditEvent.companyId, companyId), eq(auditEvent.action, action)))

test.each([
  ['no cookie', undefined, 'session:any', undefined, 401, 'UNAUTHENTICATED'],
  ['an unknown token', 'unknown', 'session:any', undefined, 401, 'UNAUTHENTICATED'],
  ['a revoked session', 'revoked', 'session:any', undefined, 401, 'UNAUTHENTICATED'],
  ['a session left idle too long', 'stale', 'session:any', undefined, 401, 'UNAUTHENTICATED'],
  [
    'a full session opened 7 days ago and used a minute ago',
    'full7d',
    'session:any',
    undefined,
    401,
    'UNAUTHENTICATED',
  ],
  ['an SSO session opened 12 hours ago', 'sso12h', 'session:any', undefined, 401, 'UNAUTHENTICATED'],
  ['an SSO session on a second-factor step', 'sso', 'session:pending', undefined, 403, 'PASSWORD_SESSION_REQUIRED'],
  ['a full session on a second-factor step', 'full', 'session:pending', undefined, 403, 'PASSWORD_SESSION_REQUIRED'],
  ['a password-only session on a full route', 'pending', 'session', undefined, 403, 'SECOND_FACTOR_REQUIRED'],
  ['a password-only session without a second factor', 'bob', 'member', B, 403, 'SECOND_FACTOR_SETUP_REQUIRED'],
  ['an SSO session on a password route', 'sso', 'session:password', undefined, 403, 'PASSWORD_SESSION_REQUIRED'],
  ['a company route without a company', 'full', 'member', undefined, 400, 'COMPANY_REQUIRED'],
  ['a company that is not a UUID', 'full', 'member', "x' or '1'='1", 400, 'COMPANY_REQUIRED'],
  ['a company the person is not in', 'full', 'member', C, 404, 'NOT_FOUND'],
  ['a company the person was removed from', 'full', 'member', D, 404, 'NOT_FOUND'],
  ['an SSO session in another company', 'sso', 'member', B, 403, 'SSO_SESSION_OTHER_COMPANY'],
  ['a password session where SSO is required', 'full', 'member', A, 403, 'SSO_REQUIRED'],
  ['a permission the roles do not give', 'full', 'member.manage', B, 403, 'FORBIDDEN'],
] as const)('%s is refused', async (_name, session, access, company, status, code) => {
  const answer = await call('GET', `/probe/${access}`, { cookie: cookieOf(session), company })
  expect([answer.statusCode, answer.json()]).toEqual([status, { code }])
})

test('a page of someone else than the person of the session does nothing', async () => {
  const send = (access: Access, userId: string, session = 'full') =>
    call('POST', `/probe/${access}`, {
      cookie: cookieOf(session),
      company: B,
      body: {},
      headers: { 'x-user-id': userId },
    })
  const refused = [401, { code: 'SESSION_CHANGED' }]
  for (const access of ['session:any', 'session', 'session:password', 'member', 'member.manage'] as const) {
    const answer = await send(access, eve.id)
    expect([answer.statusCode, answer.json()], access).toEqual(refused)
    // The session is good, and stays that of its person.
    expect(answer.cookies).toEqual([])
  }
  // Whatever else is wrong, this is what the page has to know first.
  const pending = await send('member', eve.id, 'pending')
  expect([pending.statusCode, pending.json()]).toEqual(refused)
  expect((await send('member', 'nobody')).json()).toEqual({ code: 'SESSION_CHANGED' })
  // Without a session, there is nobody to compare with.
  expect((await send('member', ada.id, 'revoked')).json()).toEqual({ code: 'UNAUTHENTICATED' })

  for (const own of [ada.id, ada.id.toUpperCase()]) expect((await send('member', own)).statusCode).toBe(200)
})

test('one person, two companies', async () => {
  const status = async (session: string, company: string) =>
    (await call('GET', '/probe/member', { cookie: cookieOf(session), company })).statusCode
  expect([await status('full', B), await status('full', A)]).toEqual([200, 403])
  expect([await status('sso', A), await status('sso', B)]).toEqual([200, 403])
  expect((await call('GET', '/probe/expense.create', { cookie: cookieOf('full'), company: B })).statusCode).toBe(200)
  expect((await call('GET', '/probe/session:pending', { cookie: cookieOf('pending') })).statusCode).toBe(200)
})

test('the handler is told who asks and for which company, however the id is written', async () => {
  const company = B.toUpperCase()
  const answer = await call('GET', '/api/probe/member', { cookie: cookieOf('full'), company })
  expect(answer.headers['cache-control']).toBe('no-store')
  expect(answer.json()).toEqual({
    member: {
      userId: ada.id,
      companyId: B,
      memberId: expect.any(String),
      roles: ['employee'],
      sessionId: sessions.full.id,
    },
    session: sessions.full.id,
  })
  // The company of the session is compared in the same form.
  const sso = await call('GET', '/api/probe/member', { cookie: cookieOf('sso'), company: A.toUpperCase() })
  expect(sso.json().member.companyId).toBe(A)
})

test('the browser forgets a cookie that opens nothing, and keeps one that does', async () => {
  const cookies = async (session: string, access: Access) =>
    (await call('GET', `/probe/${access}`, { cookie: cookieOf(session) })).cookies
  expect(await cookies('revoked', 'session:any')).toMatchObject([{ value: '', maxAge: 0, path: '/' }])
  expect(await cookies('pending', 'session')).toEqual([])
})

test('emergency access is recorded before it is given, once, for one company and one hour', async () => {
  const eight = await Promise.all(
    Array.from({ length: 8 }, () => call('GET', '/probe/member', { cookie: cookieOf('eve'), company: A })),
  )
  expect(eight.map((answer) => answer.statusCode)).toEqual(Array(8).fill(200))
  expect([await countEvents(A, 'emergency-access.used'), await queuedTo('alert-emergency-access')]).toEqual([
    1,
    [ada.email, eve.email],
  ])
  expect((await call('GET', '/probe/member', { cookie: cookieOf('eve'), company: E })).json()).toEqual({
    code: 'EMERGENCY_SESSION_OTHER_COMPANY',
  })
  await superDb.execute(
    sql`update auth.session set created_at = now() - interval '61 minutes' where id = ${sessions.eve.id}`,
  )
  expect((await call('GET', '/probe/member', { cookie: cookieOf('eve'), company: A })).json()).toEqual({
    code: 'EMERGENCY_SESSION_EXPIRED',
  })
})

test('one emergency session used for two companies at the same moment opens one of them', async () => {
  const used = async () =>
    (await countEvents(A, 'emergency-access.used')) + (await countEvents(E, 'emergency-access.used'))
  const before = await used()
  const answers = await Promise.all(
    [A, E, A, E, A, E, A, E].map((company) => call('GET', '/probe/member', { cookie: cookieOf('eve2'), company })),
  )
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([...Array(4).fill(200), ...Array(4).fill(403)])
  expect(await used()).toBe(before + 1)
})

test('a change from another site, or from nowhere, is refused, and an unknown path does not exist', async () => {
  const post = (origin: string | null, headers = {}) =>
    call('POST', '/probe/member', { cookie: cookieOf('full'), company: B, origin, headers, body: {} })
  expect((await post('https://evil.test')).json()).toEqual({ code: 'CROSS_SITE_REQUEST' })
  expect((await post('https://evil.test', { 'sec-fetch-site': 'same-origin' })).statusCode).toBe(403)
  expect((await post(null)).statusCode).toBe(403)
  expect((await post(null, { 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200)
  expect((await call('GET', '/api/auth/anything')).json()).toEqual({ code: 'NOT_FOUND' })
})

test('mandatory SSO blocks passwords except emergency access', () => {
  expect(isPasswordAllowed({ ssoRequired: true, isEmergencyAdmin: false })).toBe(false)
  expect(isPasswordAllowed({ ssoRequired: true, isEmergencyAdmin: true })).toBe(true)
  expect(isPasswordAllowed({ ssoRequired: false, isEmergencyAdmin: false })).toBe(true)
})
