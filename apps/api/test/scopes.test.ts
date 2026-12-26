import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { invitation, membership, ssoDomain, ssoIdentity, ssoProvider } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { companySettings } from '../src/db/schema.ts'
import { lockCompany, TransactionLost, withCompany, withPerson, withSsoDomain } from '../src/db/with-company.ts'
import { insertTwoCompanies } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'

let database: TestDatabase
let authDb: Db
let superDb: Db
let A: string
let B: string
let ada: { id: string }

beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  ;({ A, B, ada } = await insertTwoCompanies(superDb))
})

afterAll(async () => {
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

/** The three scopes, each opened for something that exists. */
const SCOPES = {
  withCompany: <T>(handle: Db, fn: (tx: Tx) => Promise<T>) => withCompany(handle, A, fn),
  withPerson: <T>(handle: Db, fn: (tx: Tx) => Promise<T>) => withPerson(handle, ada.id, fn),
  withSsoDomain: <T>(handle: Db, fn: (tx: Tx) => Promise<T>) => withSsoDomain(handle, 'acme.test', fn),
}
const EVERY_SCOPE = Object.entries(SCOPES) as [keyof typeof SCOPES, (typeof SCOPES)[keyof typeof SCOPES]][]

test('a person scope reads that person in every company and writes nothing', async () => {
  const rows = await withPerson(authDb, ada.id, (tx) => tx.select({ companyId: membership.companyId }).from(membership))
  expect(rows.map((row) => row.companyId).sort()).toEqual([A, B].sort())
  await expect(
    withPerson(authDb, ada.id, (tx) => tx.update(membership).set({ roles: ['admin'] })),
  ).rejects.toMatchObject({ cause: { code: '25006' } })
})

test('a person scope sees the enabled providers that know the person, and no domain', async () => {
  const [provider] = await superDb.select().from(ssoProvider).where(eq(ssoProvider.companyId, A))
  if (!provider) throw new Error('There is no provider')
  const seen = () => withPerson(authDb, ada.id, (tx) => tx.select({ id: ssoProvider.id }).from(ssoProvider))
  expect(await seen()).toEqual([])
  await superDb.insert(ssoIdentity).values({ providerId: provider.id, subject: 'ada', userId: ada.id })
  try {
    expect(await seen()).toEqual([{ id: provider.id }])
    expect(await withPerson(authDb, randomUUID(), (tx) => tx.select().from(ssoProvider))).toEqual([])
    expect(await withPerson(authDb, ada.id, (tx) => tx.select().from(ssoDomain))).toEqual([])
    await superDb.update(ssoProvider).set({ enabled: false }).where(eq(ssoProvider.id, provider.id))
    expect(await seen()).toEqual([])
  } finally {
    await superDb.update(ssoProvider).set({ enabled: true }).where(eq(ssoProvider.id, provider.id))
    await superDb.delete(ssoIdentity)
  }
})

test('a domain scope sees the enabled providers of that verified domain and nothing else', async () => {
  const names = (domain: string) =>
    withSsoDomain(authDb, domain, (tx) => tx.select({ name: ssoProvider.name }).from(ssoProvider))
  expect(await names('acme.test')).toEqual([{ name: 'Acme SSO' }])
  expect(await names('pending.test')).toEqual([])
  expect(await withSsoDomain(authDb, 'acme.test', (tx) => tx.select({ id: membership.id }).from(membership))).toEqual(
    [],
  )
  await expect(withSsoDomain(authDb, 'Acme.test', async () => 1)).rejects.toThrow('The domain is not valid')

  const enable = (enabled: boolean) => superDb.update(ssoProvider).set({ enabled }).where(eq(ssoProvider.companyId, A))
  await enable(false)
  try {
    expect(await names('acme.test')).toEqual([])
  } finally {
    await enable(true)
  }
})

test('a person scope and a domain scope also see three columns of the settings of every company', async () => {
  const { companyId, ssoRequired, locale } = companySettings
  for (const scope of [SCOPES.withPerson, SCOPES.withSsoDomain]) {
    const settings = await scope(authDb, (tx) => tx.select({ companyId, ssoRequired, locale }).from(companySettings))
    expect(settings.map((row) => row.companyId).sort()).toEqual([A, B].sort())
    await expect(scope(authDb, (tx) => tx.select().from(companySettings))).rejects.toMatchObject({
      cause: { code: '42501' },
    })
  }
})

test.each(EVERY_SCOPE)('%s runs at read committed, whatever the server defaults to', async (_, scope) => {
  const url = new URL(database.authUrl)
  url.searchParams.set('options', '-c default_transaction_isolation=serializable')
  const strictDb = createDb(url.href, { maxConnections: 1 })
  try {
    const level = sql`select current_setting('transaction_isolation') as level`
    expect((await strictDb.execute(level)).rows).toEqual([{ level: 'serializable' }])
    expect((await scope(strictDb, (tx) => tx.execute(level))).rows).toEqual([{ level: 'read committed' }])
  } finally {
    await strictDb.$client.end()
  }
})

test.each(EVERY_SCOPE)('%s refuses a transaction, and a query made after its end', async (name, scope) => {
  await expect(scope(authDb, (tx) => scope(tx as unknown as Db, async () => 1))).rejects.toThrow(
    `${name} needs the database handle, not a transaction`,
  )
  const kept: { tx?: Tx } = {}
  await scope(authDb, async (tx) => {
    kept.tx = tx
  })
  await expect(kept.tx?.execute(sql`select 1`)).rejects.toMatchObject({
    cause: { message: `This query was made after its ${name} call had ended` },
  })
})

test.each(EVERY_SCOPE)('%s does not report success when a failed query was caught inside it', async (name, scope) => {
  const oneConnectionDb = createDb(database.authUrl, { maxConnections: 1 })
  try {
    const lost = await scope(oneConnectionDb, async (tx) => {
      await tx.execute(sql`select 1 / 0`).catch(() => {})
      return 'done'
    }).catch((error: unknown) => error)
    expect(lost).toBeInstanceOf(TransactionLost)
    expect(lost).toMatchObject({
      message: `Nothing that this ${name} call did was saved: one of its queries had failed`,
    })
    // The connection stays in use, and a query that fails inside a savepoint loses nothing but the savepoint.
    const saved = scope(oneConnectionDb, async (tx) => {
      await tx.transaction((savepoint) => savepoint.execute(sql`select 1 / 0`)).catch(() => {})
      return 'done'
    })
    expect(await saved).toBe('done')
  } finally {
    await oneConnectionDb.$client.end()
  }
})

test('a change that was lost is reported, and is not there', async () => {
  const invite = (tx: Tx, tokenHash: Buffer) =>
    tx.insert(invitation).values({
      companyId: B,
      emailNormalized: 'dana@acme.test',
      roles: ['employee'],
      tokenHash,
      locale: 'en',
      expiresAt: new Date(),
    })
  const change = withCompany(authDb, B, async (tx) => {
    await invite(tx, Buffer.from('first'))
    // The address already has an open invitation, so this query fails, and the transaction with it.
    await invite(tx, Buffer.from('second')).catch(() => {})
  })
  await expect(change).rejects.toBeInstanceOf(TransactionLost)
  expect(await superDb.$count(invitation, eq(invitation.companyId, B))).toBe(0)
})

test('a pooled connection carries neither a person nor a domain over', async () => {
  const oneConnectionDb = createDb(database.authUrl, { maxConnections: 1 })
  try {
    await withPerson(oneConnectionDb, ada.id, async () => {})
    await withSsoDomain(oneConnectionDb, 'acme.test', async () => {})
    expect(await oneConnectionDb.select({ id: membership.id }).from(membership)).toEqual([])
    expect(await oneConnectionDb.select({ id: ssoProvider.id }).from(ssoProvider)).toEqual([])
  } finally {
    await oneConnectionDb.$client.end()
  }
})

test('locking a company holds up another change of it, but neither a new row of it nor another company', async () => {
  const lockOrFail = (companyId: string) =>
    withCompany(authDb, companyId, async (tx) => {
      await tx.execute(sql`set local lock_timeout = '200ms'`)
      await lockCompany(tx, companyId)
    })
  await withCompany(authDb, A, async (tx) => {
    await lockCompany(tx, A)
    await expect(lockOrFail(A)).rejects.toMatchObject({ cause: { code: '55P03' } })
    await lockOrFail(B)
    await withCompany(authDb, A, (other) =>
      other.insert(invitation).values({
        companyId: A,
        emailNormalized: 'carla@acme.test',
        roles: ['employee'],
        tokenHash: Buffer.from('hash'),
        locale: 'en',
        expiresAt: new Date(),
      }),
    )
  })
  await lockOrFail(A)
})
