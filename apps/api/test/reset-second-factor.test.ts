import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { recoveryCode, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import type { Deps } from '../src/deps.ts'
import {
  queuedActions,
  queuedEmails,
  seedCompany,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf as actionsIn } from './support/rows.ts'
import { type Call, startTestServer } from './support/server.ts'

const PASSWORD = 'correct horse battery staple'
const RESET = 'account.second-factor.reset-by-operator'
const command = join(import.meta.dirname, '..', 'dist', 'cli', 'reset-second-factor.js')

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let deps: Deps
let call: Call
let acme: { id: string }
let bravo: { id: string }
let charlie: { id: string }
/** Administers Acme, works at Bravo, and was removed from Charlie. */
let ada: Awaited<ReturnType<typeof seedPerson>>
let bob: Awaited<ReturnType<typeof seedPerson>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, { background: true })
  ;({ deps, call } = server)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await superDb.execute(
    'truncate auth."user", auth.company, auth.outbox, auth.rate_limit, app.company_settings, app.audit_event cascade',
  )
  acme = await seedCompany(superDb, { name: 'Acme' })
  bravo = await seedCompany(superDb, { name: 'Bravo' })
  charlie = await seedCompany(superDb, { name: 'Charlie' })
  ada = await seedPerson(superDb, { email: 'ada@acme.test', password: PASSWORD, secondFactor: true, locale: 'de' })
  bob = await seedPerson(superDb, { email: 'bob@acme.test', password: PASSWORD, secondFactor: true })
  await seedMember(superDb, acme.id, ada.id, ['admin'])
  await seedMember(superDb, bravo.id, ada.id, ['employee'])
  await seedMember(superDb, charlie.id, ada.id, ['employee'], { removed: true })
  await seedMember(superDb, acme.id, bob.id, ['employee'])
})

/** Runs the command as the operator does in the container of the server, whose environment it has. */
function runCli(args: string[], env: Record<string, string> = server.env) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [command, ...args], { env, encoding: 'utf8' })
  return { status, stdout, stderr }
}

const actionsOf = (companyId: string) => actionsIn(superDb, companyId)
const statusOf = async (cookie: string) => (await call('GET', '/api/session', { cookie })).statusCode
const signIn = (email: string) => call('POST', '/api/session/password', { body: { email, password: PASSWORD } })
const factorsOf = async ({ id }: { id: string }) => [
  await superDb.$count(totp, eq(totp.userId, id)),
  await superDb.$count(recoveryCode, eq(recoveryCode.userId, id)),
]

test('the operator resets a lost second factor, and every company of the person sees it in its log', async () => {
  const provider = await seedProvider(superDb, acme.id)
  const sso = { providerId: provider.id, companyId: acme.id }
  const sessions = [
    await seedSession(superDb, ada.id, 'password+totp'),
    await seedSession(superDb, ada.id, 'password'),
    await seedSession(superDb, ada.id, 'saml', { sso }),
  ]
  const ofBob = await seedSession(superDb, bob.id, 'password+totp')

  expect(runCli(['ada@acme.test'])).toEqual({
    status: 0,
    stdout: 'The second factor of ada@acme.test is reset. They enrol again at their next sign-in.\n',
    stderr: '',
  })

  for (const { cookie } of sessions) expect(await statusOf(cookie)).toBe(401)
  expect(await factorsOf(ada)).toEqual([0, 0])
  expect((await signIn(ada.email)).json()).toEqual({ next: 'second-factor-setup' })
  expect([await statusOf(ofBob.cookie), await factorsOf(bob)]).toEqual([200, [1, 10]])

  await deps.outbox.dispatch()
  expect(await actionsOf(acme.id)).toEqual([RESET])
  expect(await actionsOf(bravo.id)).toEqual([RESET])
  expect(await actionsOf(charlie.id)).toEqual([])
  expect(await queuedEmails(superDb, 'second-factor-changed')).toEqual([
    { to: ada.email, locale: 'de', template: 'second-factor-changed', data: {} },
  ])
})

test('the address may be typed in another way, and the email goes to the one that the account has', async () => {
  expect(runCli([' ADA@Acme.test ']).status).toBe(0)
  expect(await factorsOf(ada)).toEqual([0, 0])
  expect((await queuedEmails(superDb, 'second-factor-changed')).map(({ to }) => to)).toEqual([ada.email])
})

test('an address that nobody has, or that nobody proved, changes nothing', async () => {
  const unproved = await seedPerson(superDb, { email: 'new@acme.test', password: PASSWORD, verified: false })
  for (const address of ['nobody@acme.test', 'new@acme.test', 'not an address', '']) {
    expect(runCli([address]), address).toEqual({
      status: 1,
      stdout: 'No account has this address.\n',
      stderr: '',
    })
  }
  expect([await queuedActions(superDb, unproved.id), await factorsOf(ada)]).toEqual([[], [1, 10]])
})

test.each([[[]], [['ada@acme.test', 'bob@acme.test']]])('the arguments %j are refused', async (args) => {
  expect(runCli(args)).toEqual({ status: 1, stdout: '', stderr: 'Usage: reset-second-factor.js <email>\n' })
  expect([await factorsOf(ada), await factorsOf(bob)]).toEqual([
    [1, 10],
    [1, 10],
  ])
})

test('what prevents the reset is told in one line, without the address or a secret', () => {
  const unreachable = { ...server.env, AUTH_DATABASE_URL: 'postgres://reimbear_auth:auth-password@127.0.0.1:1/none' }
  expect(runCli(['ada@acme.test'], unreachable)).toEqual({
    status: 1,
    stdout: '',
    stderr: 'The second factor was not reset (ECONNREFUSED)\n',
  })
  expect(runCli(['ada@acme.test'], { ...server.env, SECRET_KEY: '' })).toEqual({
    status: 1,
    stdout: '',
    stderr: 'Configuration error: SECRET_KEY is required\n',
  })
})
