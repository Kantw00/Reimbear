import { randomBytes, randomUUID } from 'node:crypto'
import { type SQL, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { cleanupTask } from '../src/auth/cleanup.ts'
import { authUser, emailToken, rateLimit, session, ssoAssertionSeen, ssoFlow } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import type { Deps } from '../src/deps.ts'
import { outboxRow } from '../src/jobs/outbox.ts'
import { seedCompany, seedPerson, seedProvider } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let deps: Deps

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  deps = server.deps
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  for (const table of [session, ssoFlow, ssoAssertionSeen, emailToken, rateLimit, outboxRow, authUser]) {
    await superDb.delete(table)
  }
})

/** The time that is this long ago for the database, such as `1 day`. */
const ago = (interval: string): SQL<Date> => sql`now() - ${interval}::interval`

/** What each table holds, by the name of the row. Every row that is past its limit is named `past`, and more. */
type Rows = Record<string, string[]>

const names = new Map<string, string>()
/** Makes an id, or the bytes of a hash, that `remainingRows` gives this name. */
function named(name: string): string {
  const id = randomUUID()
  names.set(id, name)
  return id
}
const namedBytes = (name: string): Buffer => {
  const bytes = randomBytes(32)
  names.set(bytes.toString('hex'), name)
  return bytes
}

async function remainingRows(): Promise<Rows> {
  const read = async (table: string, column: string): Promise<string[]> => {
    const rows = await superDb.execute<{ key: string }>(
      sql`select ${sql.raw(column)} as key from auth.${sql.raw(table)}`,
    )
    return rows.rows.map(({ key }) => names.get(key) ?? key).sort()
  }
  return {
    session: await read('session', 'id'),
    ssoFlow: await read('sso_flow', 'id'),
    ssoAssertionSeen: await read('sso_assertion_seen', 'key'),
    emailToken: await read('email_token', `encode(token_hash, 'hex')`),
    rateLimit: await read('rate_limit', 'key'),
    outbox: await read('outbox', 'id'),
    user: await read('"user"', 'id'),
  }
}

/** Writes, in each table, one row past each limit and one just inside it, and returns the rows that must stay. */
async function seedExpiredAndFresh(): Promise<Rows> {
  const company = await seedCompany(superDb)
  const { id: providerId } = await seedProvider(superDb, company.id)
  const { id: userId } = await seedPerson(superDb, { email: 'ada@acme.test' })
  names.set(userId, 'verified')
  await superDb.update(authUser).set({ createdAt: ago('1 year') })

  const person = (name: string, createdAt: SQL<Date>) => {
    const id = named(name)
    return { id, name, email: `${id}@acme.test`, emailNormalized: `${id}@acme.test`, createdAt }
  }
  await superDb
    .insert(authUser)
    .values([
      person('past', ago('2 days 1 minute')),
      person('unverified for less than two days', ago('1 day 23 hours 59 minutes')),
    ])

  const opened = (name: string, absoluteExpiresAt: SQL<Date>, revokedAt: SQL<Date> | null = null) => ({
    id: named(name),
    tokenHash: randomBytes(32),
    userId,
    method: 'password+totp' as const,
    idleExpiresAt: absoluteExpiresAt,
    absoluteExpiresAt,
    revokedAt,
  })
  await superDb
    .insert(session)
    .values([
      opened('past', ago('1 day 1 minute')),
      opened('past, revoked', ago('-6 days'), ago('1 day 1 minute')),
      opened('expired for less than a day', ago('23 hours 59 minutes')),
      opened('revoked for less than a day', ago('-6 days'), ago('23 hours 59 minutes')),
      opened('live', ago('-6 days')),
    ])

  const flow = (name: string, expiresAt: SQL<Date>) => ({
    id: named(name),
    providerId,
    purpose: 'sign-in' as const,
    configVersion: 1,
    browserHash: randomBytes(32),
    returnTo: '/',
    expiresAt,
  })
  await superDb
    .insert(ssoFlow)
    .values([flow('past', ago('61 minutes')), flow('expired for less than an hour', ago('59 minutes'))])

  await superDb.insert(ssoAssertionSeen).values([
    { providerId, key: 'past', expiresAt: ago('1 minute') },
    { providerId, key: 'not expired', expiresAt: ago('-1 minute') },
  ])

  const token = (name: string, expiresAt: SQL<Date>) => ({
    tokenHash: namedBytes(name),
    userId,
    purpose: 'reset-password' as const,
    expiresAt,
  })
  await superDb
    .insert(emailToken)
    .values([token('past', ago('1 day 1 minute')), token('expired for less than a day', ago('23 hours 59 minutes'))])

  const window = (name: string, windowStart: SQL<Date>) => ({
    key: namedBytes(name).toString('hex'),
    windowStart,
    count: 1,
  })
  await superDb
    .insert(rateLimit)
    .values([window('past', ago('1 day 1 minute')), window('younger than a day', ago('23 hours 59 minutes'))])

  const row = (name: string, dispatchedAt: SQL<Date> | null) => ({
    id: named(name),
    kind: 'email' as const,
    payloadEncrypted: 'sealed',
    createdAt: ago('30 days'),
    dispatchedAt,
  })
  await superDb
    .insert(outboxRow)
    .values([
      row('past', ago('7 days 1 minute')),
      row('sent less than seven days ago', ago('6 days 23 hours 59 minutes')),
      row('not sent', null),
    ])

  return {
    session: ['expired for less than a day', 'live', 'revoked for less than a day'],
    ssoFlow: ['expired for less than an hour'],
    ssoAssertionSeen: ['not expired'],
    emailToken: ['expired for less than a day'],
    rateLimit: ['younger than a day'],
    outbox: ['not sent', 'sent less than seven days ago'],
    user: ['unverified for less than two days', 'verified'],
  }
}

test('the clean-up removes what has expired and nothing else', async () => {
  const log = { error: vi.fn() }
  const fresh = await seedExpiredAndFresh()
  await cleanupTask(deps, log).run()
  expect(await remainingRows()).toEqual(fresh)
  expect(log.error).not.toHaveBeenCalled()
})

test('deletions that fail do not stop the others, and each is logged with its table and its code', async () => {
  const log = { error: vi.fn() }
  const fresh = await seedExpiredAndFresh()
  await superDb.execute(sql`revoke delete on auth.session from reimbear_auth`)
  await superDb.execute(sql`create table auth.keeps_users as select id from auth."user"`)
  await superDb.execute(sql`alter table auth.keeps_users add foreign key (id) references auth."user"`)
  try {
    await cleanupTask(deps, log).run()
  } finally {
    await superDb.execute(sql`drop table auth.keeps_users`)
    await superDb.execute(sql`grant delete on auth.session to reimbear_auth`)
  }
  expect(log.error.mock.calls).toEqual([
    [{ task: 'clean-up', table: 'session', code: '42501' }, 'A table could not be cleaned'],
    [{ task: 'clean-up', table: 'user', code: '23503' }, 'A table could not be cleaned'],
  ])
  const { session: sessions, user: users, ...others } = await remainingRows()
  const { session: _, user: __, ...freshOthers } = fresh
  expect(others).toEqual(freshOthers)
  expect(sessions).toHaveLength(5)
  expect(users).toHaveLength(3)
})

test('the clean-up runs every hour', () => {
  expect(cleanupTask(deps, { error: vi.fn() })).toMatchObject({ name: 'clean-up', everySeconds: 3600 })
})
