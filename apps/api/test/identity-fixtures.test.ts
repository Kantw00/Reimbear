import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { verifyPassword } from '../src/auth/passwords.ts'
import { hashRecoveryCode } from '../src/auth/recovery-codes.ts'
import { createSessions, type SessionMethod } from '../src/auth/sessions.ts'
import { openTotpSecret } from '../src/auth/totp.ts'
import { deriveKey } from '../src/crypto/secrets.ts'
import { authUser, recoveryCode, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { companySettings } from '../src/db/schema.ts'
import { createOutbox } from '../src/jobs/outbox.ts'
import {
  queuedActions,
  requireSso,
  seedCompany,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key } from './valid-env.ts'

// The fixtures write what the product would have written. A mistake in one would make many tests lie.

let database: TestDatabase
let authDb: Db
let superDb: Db

beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
})

afterAll(async () => {
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

const tokenOf = (cookie: string) => cookie.replace('__Host-reimbear_session=', '')

test('a seeded person signs in with the password, the codes of the secret and the recovery codes', async () => {
  const password = 'a password for the tests'
  const person = await seedPerson(superDb, { email: 'full@acme.test', password, secondFactor: true })
  const [user] = await superDb.select().from(authUser)
  expect(await verifyPassword(user?.passwordHash ?? null, password)).toBe(true)
  const [factor] = await superDb.select().from(totp)
  expect(openTotpSecret(key, person.id, factor?.secretEncrypted ?? '')).toEqual(person.totpSecret)
  const stored = (await superDb.select().from(recoveryCode)).map((row) => row.codeHash.toString('hex'))
  const codeKey = deriveKey(key, 'recovery-code')
  expect(person.recoveryCodes).toHaveLength(10)
  expect(person.recoveryCodes.map((code) => hashRecoveryCode(codeKey, code).toString('hex')).sort()).toEqual(
    stored.sort(),
  )
})

test('a seeded company can require single sign-on, and a seeded session comes from its provider', async () => {
  const company = await seedCompany(superDb)
  const admin = await seedPerson(superDb, { email: 'admin@acme.test' })
  await seedMember(superDb, company.id, admin.id, ['admin'], { emergencyAccess: true })
  const provider = await seedProvider(superDb, company.id, { kind: 'oidc', tested: true, verifiedDomain: 'acme.test' })
  await requireSso(superDb, company.id)
  expect(await superDb.$count(companySettings, sql`sso_required`)).toBe(1)

  const sso = { providerId: provider.id, companyId: company.id }
  const { id, cookie } = await seedSession(superDb, admin.id, 'oidc', { sso })
  expect(await createSessions(authDb).find(tokenOf(cookie))).toMatchObject({ id, ssoCompanyId: company.id })
})

test('a seeded session is as old as it is told to be', async () => {
  const { id: userId } = await seedPerson(superDb, { email: 'sessions@acme.test' })
  const sessions = createSessions(authDb)
  const find = async (method: SessionMethod, options: Parameters<typeof seedSession>[3]) =>
    sessions.find(tokenOf((await seedSession(superDb, userId, method, options)).cookie))
  const found = await find('password+totp', { createdMinutesAgo: 61 })
  expect(Math.round((Date.now() - (found?.createdAt.getTime() ?? 0)) / 60_000)).toBe(61)
  expect(await find('password', { createdMinutesAgo: 9 })).not.toBeNull()
  expect(await find('password', { createdMinutesAgo: 10 })).toBeNull()
  expect(await find('password+totp', { idleExpired: true })).toBeNull()
  expect(await find('password+totp', { revoked: true })).toBeNull()
})

test('the account events of one person are read from the outbox in order', async () => {
  const [one, two] = [
    await seedPerson(superDb, { email: 'a@acme.test' }),
    await seedPerson(superDb, { email: 'b@acme.test' }),
  ]
  const outbox = createOutbox(authDb, key, { error: () => {} })
  for (const [userId, action] of [
    [one.id, 'second-factor.enrolled'],
    [two.id, 'password.reset'],
    [one.id, 'password.changed'],
  ] as const) {
    await authDb.transaction((tx) => outbox.queueWork(tx, { kind: 'account-event', userId, action }))
  }
  expect(await queuedActions(superDb, one.id)).toEqual(['second-factor.enrolled', 'password.changed'])
})
