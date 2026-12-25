import { eq, sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { migrate } from '../src/db/migrate.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { createTestDatabase, type TestDatabase, tablesWithoutForcedRls } from './support/postgres.ts'

const A = '0193b3a0-7c1e-7000-8000-00000000000a'
const B = '0193b3a0-7c1e-7000-8000-00000000000b'
const defaults = { country: 'CH', currency: 'CHF', locale: 'en', ssoRequired: false } as const

let database: TestDatabase
let ownerUrl: string
let roles: TestDatabase['roles']
let db: Db
let oneConnectionDb: Db
let ownerDb: Db

beforeAll(async () => {
  database = await createTestDatabase()
  ownerUrl = database.ownerUrl
  roles = database.roles
  db = createDb(database.appUrl)
  oneConnectionDb = createDb(database.appUrl, { maxConnections: 1 })
  ownerDb = createDb(database.ownerUrl)
  await ownerDb.insert(companySettings).values([
    { ...defaults, companyId: A },
    { ...defaults, companyId: B },
  ])
})

afterAll(async () => {
  await Promise.all([db, oneConnectionDb, ownerDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

/** Opens one connection, runs one query on it and closes it. */
async function queryOnce(url: string, text: string): Promise<Record<string, unknown>[]> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return (await client.query(text)).rows
  } finally {
    await client.end()
  }
}

test('a query without a company returns nothing', async () => {
  expect(await db.select().from(companySettings)).toEqual([])
})

test('a write without a company is refused or changes nothing', async () => {
  await expect(db.insert(companySettings).values({ ...defaults, companyId: A })).rejects.toMatchObject({
    cause: { code: '42501' },
  })
  expect(await db.update(companySettings).set({ locale: 'fr' }).returning()).toEqual([])
  expect(await db.delete(companySettings).returning()).toEqual([])
  expect(await ownerDb.select().from(companySettings).orderBy(companySettings.companyId)).toEqual([
    { ...defaults, companyId: A },
    { ...defaults, companyId: B },
  ])
})

test('company A cannot read or write company B', async () => {
  const rows = await withCompany(db, A, (tx) => tx.select().from(companySettings))
  expect(rows.map((r) => r.companyId)).toEqual([A])
  await expect(
    withCompany(db, A, (tx) => tx.insert(companySettings).values({ ...defaults, companyId: B })),
  ).rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(withCompany(db, A, (tx) => tx.update(companySettings).set({ companyId: B }))).rejects.toMatchObject({
    cause: { code: '42501' },
  })
})

test('a change made by company A leaves company B untouched', async () => {
  const changed = await withCompany(db, A, (tx) => tx.update(companySettings).set({ ssoRequired: true }).returning())
  expect(changed).toEqual([{ ...defaults, companyId: A, ssoRequired: true }])
  const deleted = await withCompany(db, A, (tx) =>
    tx.delete(companySettings).where(eq(companySettings.companyId, B)).returning(),
  )
  expect(deleted).toEqual([])
  expect(await withCompany(db, B, (tx) => tx.select().from(companySettings))).toEqual([{ ...defaults, companyId: B }])
  await withCompany(db, A, (tx) => tx.update(companySettings).set({ ssoRequired: false }))
})

test('concurrent requests keep their own company', async () => {
  const ids = await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      withCompany(db, i % 2 ? A : B, async (tx) => (await tx.select().from(companySettings))[0]?.companyId),
    ),
  )
  ids.forEach((id, i) => {
    expect(id).toBe(i % 2 ? A : B)
  })
})

test('a pooled connection never carries a company over', async () => {
  await withCompany(oneConnectionDb, A, (tx) => tx.select().from(companySettings))
  expect(await oneConnectionDb.select().from(companySettings)).toEqual([])
})

test('a pooled connection carries no company over after a failed request', async () => {
  const failing = withCompany(oneConnectionDb, A, async (tx) => {
    await tx.select().from(companySettings)
    throw new Error('The request failed')
  })
  await expect(failing).rejects.toThrow('The request failed')
  expect(await oneConnectionDb.select().from(companySettings)).toEqual([])
})

test('withCompany refuses a transaction and a malformed id', async () => {
  await expect(withCompany(db, A, (tx) => withCompany(tx as unknown as Db, B, async () => 1))).rejects.toThrow(
    'withCompany needs the database handle, not a transaction',
  )
  await expect(withCompany(db, "x' or '1'='1", async () => 1)).rejects.toThrow('The company id must be a UUID')
})

test('every business table enforces isolation', async () => {
  expect(await tablesWithoutForcedRls(ownerDb)).toEqual([])
})

test('the isolation check names every table that is not protected like the others', async () => {
  const policy = sql.raw(`for all to reimbear_app
    using (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
    with check (company_id = nullif(current_setting('app.company_id', true), '')::uuid)`)
  const unprotected = [
    sql`create table app.t1_without_policy (company_id uuid not null)`,
    sql`create table app.t2_not_forced (company_id uuid not null);
        alter table app.t2_not_forced enable row level security;
        create policy company_isolation on app.t2_not_forced ${policy}`,
    sql`create table app.t3_open_policy (company_id uuid not null);
        alter table app.t3_open_policy enable row level security;
        alter table app.t3_open_policy force row level security;
        create policy company_isolation on app.t3_open_policy for all to reimbear_app using (true) with check (true)`,
    sql`create table app.t4_second_policy (company_id uuid not null);
        alter table app.t4_second_policy enable row level security;
        alter table app.t4_second_policy force row level security;
        create policy company_isolation on app.t4_second_policy ${policy};
        create policy everything on app.t4_second_policy for select to reimbear_app using (true)`,
    sql`create table app.t5_optional_company (company_id uuid);
        alter table app.t5_optional_company enable row level security;
        alter table app.t5_optional_company force row level security;
        create policy company_isolation on app.t5_optional_company ${policy}`,
    sql`create table app.t6_other_role (company_id uuid not null);
        alter table app.t6_other_role enable row level security;
        alter table app.t6_other_role force row level security;
        create policy company_isolation on app.t6_other_role for all to public
          using (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
          with check (company_id = nullif(current_setting('app.company_id', true), '')::uuid)`,
  ]
  try {
    for (const statements of unprotected) await ownerDb.execute(statements)
    expect(await tablesWithoutForcedRls(ownerDb)).toEqual([
      't1_without_policy',
      't2_not_forced',
      't3_open_policy',
      't4_second_policy',
      't5_optional_company',
      't6_other_role',
    ])
  } finally {
    await ownerDb.execute(sql`
      drop table if exists app.t1_without_policy, app.t2_not_forced, app.t3_open_policy, app.t4_second_policy,
        app.t5_optional_company, app.t6_other_role`)
  }
  expect(await tablesWithoutForcedRls(ownerDb)).toEqual([])
})

test('the app role cannot reach the identity or job schemas', async () => {
  await expect(db.execute(sql`select * from auth."user"`)).rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(db.execute(sql`select * from pgboss.job`)).rejects.toMatchObject({ cause: { code: '42501' } })
})

test('the app role cannot create a table or switch row-level security off', async () => {
  for (const statement of [
    sql`create table app.mine (id int)`,
    sql`create table public.mine (id int)`,
    sql`create temporary table mine (id int)`,
    sql`alter table app.company_settings disable row level security`,
  ]) {
    await expect(db.execute(statement)).rejects.toMatchObject({ cause: { code: '42501' } })
  }
  const withoutRowSecurity = db.transaction(async (tx) => {
    await tx.execute(sql`set local row_security = off`)
    return tx.select().from(companySettings)
  })
  await expect(withoutRowSecurity).rejects.toMatchObject({ cause: { code: '42501' } })
})

test('each role signs in with its password and none can bypass isolation', async () => {
  for (const [url, name] of [
    [database.appUrl, 'reimbear_app'],
    [database.authUrl, 'reimbear_auth'],
    [database.jobsUrl, 'reimbear_jobs'],
  ] as const) {
    expect(await queryOnce(url, 'select current_user as name')).toEqual([{ name }])
    const wrongPassword = new URL(url)
    wrongPassword.password = 'not-the-password'
    await expect(queryOnce(wrongPassword.href, 'select 1')).rejects.toMatchObject({ code: '28P01' })
  }
  const attributes = await ownerDb.execute(sql`
    select rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    from pg_roles where rolname in ('reimbear_app', 'reimbear_auth', 'reimbear_jobs') order by rolname`)
  expect(attributes.rows).toEqual(
    ['reimbear_app', 'reimbear_auth', 'reimbear_jobs'].map((rolname) => ({
      rolname,
      rolcanlogin: true,
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
    })),
  )
})

test('the app role gives up a transaction left idle', async () => {
  expect(await queryOnce(database.appUrl, 'show idle_in_transaction_session_timeout')).toEqual([
    { idle_in_transaction_session_timeout: '30s' },
  ])
})

test('each role reaches its own schema only', async () => {
  const usage = await ownerDb.execute(sql`
    select r.rolname, n.nspname
    from pg_roles r cross join pg_namespace n
    where r.rolname in ('reimbear_app', 'reimbear_auth', 'reimbear_jobs')
      and n.nspname in ('public', 'app', 'auth', 'pgboss')
      and has_schema_privilege(r.rolname, n.nspname, 'usage')
    order by r.rolname, n.nspname`)
  expect(usage.rows).toEqual([
    { rolname: 'reimbear_app', nspname: 'app' },
    { rolname: 'reimbear_auth', nspname: 'auth' },
    { rolname: 'reimbear_jobs', nspname: 'pgboss' },
  ])
})

test('migrate is safe to repeat and to run twice at once', async () => {
  await Promise.all([migrate(ownerUrl, roles), migrate(ownerUrl, roles)])
  await migrate(ownerUrl, roles)
})

test('first starts at the same time apply each migration once', async () => {
  // Two servers start on each database, and both databases are in one PostgreSQL server, whose roles they share.
  const databases = await Promise.all([createTestDatabase({ empty: true }), createTestDatabase({ empty: true })])
  try {
    await Promise.all(databases.flatMap(({ ownerUrl }) => [migrate(ownerUrl, roles), migrate(ownerUrl, roles)]))
    for (const { ownerUrl, appUrl } of databases) {
      const applied = await queryOnce(ownerUrl, 'select name from public.schema_migration order by name')
      expect(applied).toEqual([{ name: '0001_foundation.sql' }])
      expect(await queryOnce(appUrl, 'select * from app.company_settings')).toEqual([])
      await expect(queryOnce(appUrl, 'create temporary table mine (id int)')).rejects.toMatchObject({ code: '42501' })
    }
  } finally {
    await Promise.all(databases.map((database) => database.drop()))
  }
})

test('a start waits for the one that is already migrating', async () => {
  const empty = await createTestDatabase({ empty: true })
  const blocker = new pg.Client({ connectionString: empty.ownerUrl })
  await blocker.connect()
  try {
    // An open transaction that created the first schema holds the first migration where it creates its own.
    await blocker.query('begin; create schema auth')
    const starts = Promise.all([migrate(empty.ownerUrl, roles), migrate(empty.ownerUrl, roles)])
    const locks = async () =>
      (
        await blocker.query(`
          select count(*) filter (where granted)::int as held, count(*) filter (where not granted)::int as waiting
          from pg_locks
          where locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`)
      ).rows[0]
    try {
      await expect.poll(locks, { timeout: 15_000 }).toEqual({ held: 1, waiting: 1 })
    } finally {
      await blocker.query('rollback')
      await starts
    }
    const applied = await queryOnce(empty.ownerUrl, 'select name from public.schema_migration')
    expect(applied).toEqual([{ name: '0001_foundation.sql' }])
  } finally {
    await blocker.end()
    await empty.drop()
  }
})

test('migrate refuses a role it does not know and a missing role', async () => {
  const unknown = [...roles, { name: 'postgres', password: 'x' }] as unknown as typeof roles
  await expect(migrate(ownerUrl, unknown)).rejects.toThrow('Unknown database role')
  await expect(migrate(ownerUrl, roles.slice(1))).rejects.toThrow(`A password is needed for the role ${roles[0]?.name}`)
})
