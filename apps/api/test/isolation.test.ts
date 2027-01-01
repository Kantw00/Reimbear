import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { eq, sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { migrate } from '../src/db/migrate.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { createTestDatabase, type TestDatabase, tablesWithoutForcedRls } from './support/postgres.ts'

const A = '0193b3a0-7c1e-7000-8000-00000000000a'
const B = '0193b3a0-7c1e-7000-8000-00000000000b'
const defaults = {
  country: 'CH',
  currency: 'CHF',
  locale: 'en',
  ssoRequired: false,
  timeZone: null,
  timeZoneChanged: false,
  distanceUnit: 'km',
  taxMode: 'rates',
} as const

/** What `public.schema_migration` holds once every migration file has been applied, read in the order of the names. */
const EVERY_MIGRATION = readdirSync(new URL('../src/db/migrations/', import.meta.url))
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((name) => ({ name }))

let database: TestDatabase
let ownerUrl: string
let roles: TestDatabase['roles']
let db: Db
let oneConnectionDb: Db
let superDb: Db

beforeAll(async () => {
  database = await createTestDatabase()
  ownerUrl = database.ownerUrl
  roles = database.roles
  db = createDb(database.appUrl)
  oneConnectionDb = createDb(database.appUrl, { maxConnections: 1 })
  superDb = createDb(database.superuserUrl)
  await superDb.insert(companySettings).values([
    { ...defaults, companyId: A },
    { ...defaults, companyId: B },
  ])
})

afterAll(async () => {
  await Promise.all([db, oneConnectionDb, superDb].map((handle) => handle?.$client.end()))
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

test('the owner of the database is not a superuser and cannot bypass row-level security', async () => {
  const attributes =
    'select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user'
  expect(await queryOnce(ownerUrl, attributes)).toEqual([
    { rolsuper: false, rolbypassrls: false, rolcreaterole: true, rolcreatedb: false },
  ])
  const rows = 'select count(*)::int as rows from app.company_settings'
  expect(await queryOnce(ownerUrl, rows)).toEqual([{ rows: 0 }])
  expect(await queryOnce(database.superuserUrl, rows)).toEqual([{ rows: 2 }])
})

test('a query without a company returns nothing', async () => {
  expect(await db.select().from(companySettings)).toEqual([])
})

test('a write without a company is refused or changes nothing', async () => {
  await expect(db.insert(companySettings).values({ ...defaults, companyId: A })).rejects.toMatchObject({
    cause: { code: '42501' },
  })
  expect(await db.update(companySettings).set({ locale: 'fr' }).returning()).toEqual([])
  await expect(db.delete(companySettings)).rejects.toMatchObject({ cause: { code: '42501' } })
  expect(await superDb.select().from(companySettings).orderBy(companySettings.companyId)).toEqual([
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
  try {
    const changed = await withCompany(db, A, (tx) => tx.update(companySettings).set({ locale: 'fr' }).returning())
    expect(changed).toEqual([{ ...defaults, companyId: A, locale: 'fr' }])
    const changedInB = await withCompany(db, A, (tx) =>
      tx.update(companySettings).set({ locale: 'de' }).where(eq(companySettings.companyId, B)).returning(),
    )
    expect(changedInB).toEqual([])
    expect(await withCompany(db, B, (tx) => tx.select().from(companySettings))).toEqual([{ ...defaults, companyId: B }])
  } finally {
    await withCompany(db, A, (tx) => tx.update(companySettings).set({ locale: defaults.locale }))
  }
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

const QUERY_AFTER_END = { cause: { message: 'This query was made after its withCompany call had ended' } }

test('a branch that outlives its failed request cannot reach the next company', async () => {
  const otherWork = Promise.withResolvers<void>()
  const lateQueries = Promise.withResolvers<PromiseSettledResult<unknown>[]>()
  const requestA = withCompany(oneConnectionDb, A, (tx) =>
    Promise.all([
      (async () => {
        await tx.select().from(companySettings)
        throw new Error('The first branch failed')
      })(),
      (async () => {
        await tx.select().from(companySettings)
        // Work that is not a query, such as a call to another service. The request fails while it lasts.
        await otherWork.promise
        lateQueries.resolve(
          await Promise.allSettled([
            tx.select().from(companySettings),
            tx.update(companySettings).set({ locale: 'de' }).returning(),
            tx.execute(sql`select company_id from app.company_settings`),
            tx.transaction((savepoint) => savepoint.select().from(companySettings)),
          ]),
        )
      })(),
    ]),
  )
  await expect(requestA).rejects.toThrow('The first branch failed')
  // The only connection now serves company B, and the second branch of A goes on while B's transaction is open.
  const requestB = await withCompany(oneConnectionDb, B, async (tx) => {
    const before = await tx.select().from(companySettings)
    otherWork.resolve()
    const late = await lateQueries.promise
    return { before, late, after: await tx.select().from(companySettings) }
  })
  expect(requestB.late).toEqual(Array.from({ length: 4 }, () => ({ status: 'rejected', reason: expect.anything() })))
  for (const query of requestB.late) expect(query).toMatchObject({ reason: QUERY_AFTER_END })
  expect(requestB.before).toEqual([{ ...defaults, companyId: B }])
  expect(requestB.after).toEqual([{ ...defaults, companyId: B }])
  expect(await superDb.select().from(companySettings).orderBy(companySettings.companyId)).toEqual([
    { ...defaults, companyId: A },
    { ...defaults, companyId: B },
  ])
})

test('a query awaited after its request has ended is refused', async () => {
  const kept: { tx?: Tx } = {}
  const handedBack = await withCompany(oneConnectionDb, A, async (tx) => {
    kept.tx = tx
    return { rows: tx.select().from(companySettings) }
  })
  const seenByB = await withCompany(oneConnectionDb, B, async (tx) => {
    const before = await tx.select().from(companySettings)
    await expect(handedBack.rows).rejects.toMatchObject(QUERY_AFTER_END)
    await expect(kept.tx?.update(companySettings).set({ locale: 'de' })).rejects.toMatchObject(QUERY_AFTER_END)
    return { before, after: await tx.select().from(companySettings) }
  })
  expect(seenByB.before).toEqual([{ ...defaults, companyId: B }])
  expect(seenByB.after).toEqual([{ ...defaults, companyId: B }])
  await expect(kept.tx?.select().from(companySettings)).rejects.toMatchObject(QUERY_AFTER_END)
})

test('a query sent before its request ends still belongs to it', async () => {
  const sent: { rows?: Promise<{ companyId: string }[]> } = {}
  await withCompany(oneConnectionDb, A, async (tx) => {
    // Calling `then` sends the query. Nothing waits for its answer before the callback returns.
    sent.rows = tx
      .select({ companyId: companySettings.companyId })
      .from(companySettings)
      .then((rows) => rows)
  })
  expect(await sent.rows).toEqual([{ companyId: A }])
})

test('a connection that the server closes during a request fails that request only', async () => {
  const request = withCompany(oneConnectionDb, A, async (tx) => {
    const backend = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
    // What the server does by itself to a transaction of the app role that stays idle too long.
    await superDb.execute(sql`select pg_terminate_backend(${backend.rows[0]?.pid})`)
    // The connection learns of it while no query is running, which is when it has nobody to tell but the process.
    await sleep(200)
    throw new Error('The request failed')
  })
  await expect(request).rejects.toThrow('The request failed')
  const rows = await withCompany(oneConnectionDb, A, (tx) => tx.select().from(companySettings))
  expect(rows.map((row) => row.companyId)).toEqual([A])
  expect(oneConnectionDb.$client.totalCount).toBe(1)
})

test('withCompany reports a commit that fails like any other failed query', async () => {
  await superDb.execute(sql`
    create table app.deferred_check (
      company_id uuid not null,
      parent uuid constraint deferred_check_parent references app.company_settings deferrable initially deferred
    );
    alter table app.deferred_check enable row level security;
    alter table app.deferred_check force row level security;
    create policy company_isolation on app.deferred_check for all to reimbear_app
      using (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
      with check (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
    grant select, insert on app.deferred_check to reimbear_app`)
  try {
    const request = withCompany(oneConnectionDb, A, (tx) =>
      tx.execute(sql`insert into app.deferred_check values (${A}, ${randomUUID()})`),
    )
    await expect(request).rejects.toMatchObject({ cause: { code: '23503', constraint: 'deferred_check_parent' } })
    expect(
      await withCompany(oneConnectionDb, A, (tx) => tx.execute(sql`select from app.deferred_check`)),
    ).toMatchObject({ rows: [] })
  } finally {
    await superDb.execute(sql`drop table if exists app.deferred_check`)
  }
})

test('withCompany refuses a transaction and a malformed id', async () => {
  await expect(withCompany(db, A, (tx) => withCompany(tx as unknown as Db, B, async () => 1))).rejects.toThrow(
    'withCompany needs the database handle, not a transaction',
  )
  await expect(withCompany(db, "x' or '1'='1", async () => 1)).rejects.toThrow('The company id must be a UUID')
})

test('every business table enforces isolation', async () => {
  expect(await tablesWithoutForcedRls(superDb)).toEqual([])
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
    for (const statements of unprotected) await superDb.execute(statements)
    expect(await tablesWithoutForcedRls(superDb)).toEqual([
      't1_without_policy',
      't2_not_forced',
      't3_open_policy',
      't4_second_policy',
      't5_optional_company',
      't6_other_role',
    ])
  } finally {
    await superDb.execute(sql`
      drop table if exists app.t1_without_policy, app.t2_not_forced, app.t3_open_policy, app.t4_second_policy,
        app.t5_optional_company, app.t6_other_role`)
  }
  expect(await tablesWithoutForcedRls(superDb)).toEqual([])
})

test('the isolation check accepts a further policy for the identity role, and for no other', async () => {
  const names: Record<string, string[]> = {}
  for (const role of ['reimbear_auth', 'reimbear_app', 'reimbear_auth, reimbear_app', 'public']) {
    await superDb.execute(sql.raw(`create policy probe on app.company_settings for select to ${role} using (true)`))
    try {
      names[role] = await tablesWithoutForcedRls(superDb)
    } finally {
      await superDb.execute(sql`drop policy probe on app.company_settings`)
    }
  }
  expect(names).toEqual({
    reimbear_auth: [],
    reimbear_app: ['company_settings'],
    'reimbear_auth, reimbear_app': ['company_settings'],
    public: ['company_settings'],
  })
})

test('the isolation check names what gets around row-level security', async () => {
  const protectedTable = (name: string) =>
    sql.raw(`create table app.${name} (company_id uuid not null);
      alter table app.${name} enable row level security;
      alter table app.${name} force row level security;
      create policy company_isolation on app.${name} for all to reimbear_app
        using (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
        with check (company_id = nullif(current_setting('app.company_id', true), '')::uuid);`)
  const allRows = sql.raw('select * from app.company_settings')
  const reachesEveryCompany = [
    sql`create view app.u1_view as ${allRows}; grant select on app.u1_view to reimbear_app`,
    sql`create view app.u2_view_as_owner with (security_invoker = false) as ${allRows}`,
    sql`create materialized view app.u3_materialized_view as ${allRows}`,
    sql`create extension file_fdw;
        create server no_file foreign data wrapper file_fdw;
        create foreign table app.u4_foreign_table (company_id uuid not null) server no_file options (filename '/dev/null')`,
    sql`${protectedTable('u5_truncate')} grant select, insert, update, delete, truncate on app.u5_truncate to reimbear_app`,
    sql`${protectedTable('u6_grant_option')} grant select on app.u6_grant_option to reimbear_app with grant option`,
    sql`${protectedTable('u7_references')} grant references (company_id) on app.u7_references to reimbear_app`,
    sql`create function app.u8_as_owner(wanted uuid) returns setof app.company_settings
          language sql security definer as 'select * from app.company_settings where company_id = wanted'`,
  ]
  const harmless = [
    sql`create view app.h1_view_as_caller with (security_invoker = true) as ${allRows};
        grant select, insert, update, delete on app.h1_view_as_caller to reimbear_app`,
    sql`${protectedTable('h2_rows_only')} grant select, insert, update, delete on app.h2_rows_only to reimbear_app`,
    sql`create function app.h3_as_caller() returns setof app.company_settings language sql as '${allRows}'`,
    sql`create function app.h4_as_owner_not_callable() returns setof app.company_settings
          language sql security definer as '${allRows}';
        revoke execute on function app.h4_as_owner_not_callable() from public`,
  ]
  try {
    for (const statements of [...reachesEveryCompany, ...harmless]) await superDb.execute(statements)
    expect(await tablesWithoutForcedRls(superDb)).toEqual([
      'u1_view',
      'u2_view_as_owner',
      'u3_materialized_view',
      'u4_foreign_table',
      'u5_truncate',
      'u6_grant_option',
      'u7_references',
      'u8_as_owner(wanted uuid)',
    ])
    // What the check is for: without a company, the app role reads every company through each of these.
    for (const everyCompany of [
      sql`select company_id from app.u1_view`,
      sql`select company_id from app.u8_as_owner(${B})`,
    ]) {
      expect((await db.execute(everyCompany)).rows).toContainEqual({ company_id: B })
    }
    expect((await db.execute(sql`select company_id from app.h1_view_as_caller`)).rows).toEqual([])
    expect((await db.execute(sql`select company_id from app.h3_as_caller()`)).rows).toEqual([])
  } finally {
    await superDb.execute(sql`
      drop view if exists app.u1_view, app.u2_view_as_owner, app.h1_view_as_caller;
      drop materialized view if exists app.u3_materialized_view;
      drop extension if exists file_fdw cascade;
      drop table if exists app.u5_truncate, app.u6_grant_option, app.u7_references, app.h2_rows_only;
      drop function if exists app.u8_as_owner(uuid), app.h3_as_caller(), app.h4_as_owner_not_callable()`)
  }
  expect(await tablesWithoutForcedRls(superDb)).toEqual([])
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
  const attributes = await superDb.execute(sql`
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

test('the roles that serve requests give up a transaction left idle', async () => {
  for (const url of [database.appUrl, database.authUrl]) {
    expect(await queryOnce(url, 'show idle_in_transaction_session_timeout')).toEqual([
      { idle_in_transaction_session_timeout: '30s' },
    ])
  }
})

test('a pool whose connections are all taken fails fast', async () => {
  const smallDb = createDb(database.appUrl, { maxConnections: 1, connectionTimeoutMs: 200 })
  const held = await smallDb.$client.connect()
  try {
    const start = performance.now()
    await expect(smallDb.select().from(companySettings)).rejects.toThrow()
    expect(performance.now() - start).toBeLessThan(2_000)
  } finally {
    held.release()
    await smallDb.$client.end()
  }
})

test('each role reaches its own schema only', async () => {
  const usage = await superDb.execute(sql`
    select r.rolname, n.nspname
    from pg_roles r cross join pg_namespace n
    where r.rolname in ('reimbear_app', 'reimbear_auth', 'reimbear_jobs')
      and n.nspname in ('public', 'app', 'auth', 'pgboss')
      and has_schema_privilege(r.rolname, n.nspname, 'usage')
    order by r.rolname, n.nspname`)
  expect(usage.rows).toEqual([
    { rolname: 'reimbear_app', nspname: 'app' },
    // For the outbox, on which it may only write.
    { rolname: 'reimbear_app', nspname: 'auth' },
    { rolname: 'reimbear_auth', nspname: 'app' },
    { rolname: 'reimbear_auth', nspname: 'auth' },
    { rolname: 'reimbear_jobs', nspname: 'pgboss' },
  ])
})

test('migrate is safe to repeat and to run twice at once', async () => {
  await Promise.all([migrate(ownerUrl, roles), migrate(ownerUrl, roles)])
  await migrate(ownerUrl, roles)
})

test('migrate can stop once the roles are ready', async () => {
  const empty = await createTestDatabase({ empty: true })
  try {
    await migrate(empty.ownerUrl, roles, { rolesOnly: true })
    const tables = `select schemaname, tablename from pg_tables
      where schemaname not in ('pg_catalog', 'information_schema')`
    expect(await queryOnce(empty.ownerUrl, tables)).toEqual([])
  } finally {
    await empty.drop()
  }
})

test('migrate takes back what everyone may do on the database, at every run', async () => {
  const name = new URL(ownerUrl).pathname.slice(1)
  const createTable = 'create temporary table mine (id int)'
  await queryOnce(database.superuserUrl, `grant all on database ${name} to public`)
  // Allowed for now, so the refusal below comes from migrate.
  await queryOnce(database.appUrl, createTable)
  await migrate(ownerUrl, roles)
  await expect(queryOnce(database.appUrl, createTable)).rejects.toMatchObject({ code: '42501' })
})

test('first starts at the same time apply each migration once', async () => {
  // Two servers start on each database, and both databases are in one PostgreSQL server, whose roles they share.
  const databases = await Promise.all([createTestDatabase({ empty: true }), createTestDatabase({ empty: true })])
  try {
    await Promise.all(databases.flatMap(({ ownerUrl }) => [migrate(ownerUrl, roles), migrate(ownerUrl, roles)]))
    for (const { ownerUrl, appUrl } of databases) {
      const applied = await queryOnce(ownerUrl, 'select name from public.schema_migration order by name')
      expect(applied).toEqual(EVERY_MIGRATION)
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
    const applied = await queryOnce(empty.ownerUrl, 'select name from public.schema_migration order by name')
    expect(applied).toEqual(EVERY_MIGRATION)
  } finally {
    await blocker.end()
    await empty.drop()
  }
})

test('an owner that is not a superuser but may bypass row-level security can migrate', async () => {
  const empty = await createTestDatabase({ empty: true })
  const databaseName = new URL(empty.ownerUrl).pathname.slice(1)
  // Roles belong to the whole server, which other test files share, hence a name of its own.
  const owner = { name: `managed_owner_${randomUUID().replaceAll('-', '')}`, password: 'managed-owner-password' }
  const url = (user: { name: string; password: string }) => {
    const address = new URL(empty.ownerUrl)
    address.username = user.name
    address.password = user.password
    return address.href
  }
  const appUrl = url(roles.find((role) => role.name === 'reimbear_app') ?? owner)
  const jobsUrl = url(roles.find((role) => role.name === 'reimbear_jobs') ?? owner)
  try {
    // The three roles exist on this server. A role with CREATEROLE holds on the roles it created exactly what is
    // granted here: the right to administer them, and neither their privileges nor the right to act as them.
    await queryOnce(
      database.superuserUrl,
      `create role ${owner.name} login createrole bypassrls password '${owner.password}';
       grant reimbear_auth, reimbear_app, reimbear_jobs to ${owner.name} with admin true, inherit false, set false;
       alter database ${databaseName} owner to ${owner.name}`,
    )
    expect(
      await queryOnce(url(owner), 'select rolsuper, rolbypassrls from pg_roles where rolname = current_user'),
    ).toEqual([{ rolsuper: false, rolbypassrls: true }])
    await Promise.all([migrate(url(owner), roles), migrate(url(owner), roles)])
    await migrate(url(owner), roles)

    expect(await queryOnce(url(owner), 'select name from public.schema_migration order by name')).toEqual(
      EVERY_MIGRATION,
    )
    const schemas = await queryOnce(
      url(owner),
      `select nspname, nspowner::regrole::text as owner from pg_namespace
       where nspname in ('app', 'auth', 'pgboss') order by nspname`,
    )
    expect(schemas).toEqual([
      { nspname: 'app', owner: owner.name },
      { nspname: 'auth', owner: owner.name },
      { nspname: 'pgboss', owner: 'reimbear_jobs' },
    ])
    await queryOnce(jobsUrl, 'create table pgboss.job (id int)')
    // The owner may act as the role that owns a schema, and holds nothing else on the three roles.
    const memberships = await queryOnce(
      url(owner),
      `select roleid::regrole::text as role, inherit_option, set_option from pg_auth_members
       where member = current_user::regrole and (inherit_option or set_option)`,
    )
    expect(memberships).toEqual([{ role: 'reimbear_jobs', inherit_option: false, set_option: true }])

    // The owner reads every company, and the app role stays confined to one.
    await queryOnce(
      url(owner),
      `insert into app.company_settings values ('${A}', 'CH', 'CHF', 'en', false), ('${B}', 'FR', 'EUR', 'fr', false)`,
    )
    expect(await queryOnce(url(owner), 'select company_id from app.company_settings order by company_id')).toEqual([
      { company_id: A },
      { company_id: B },
    ])
    const managedDb = createDb(appUrl, { maxConnections: 1 })
    const managedOwnerDb = createDb(url(owner), { maxConnections: 1 })
    try {
      expect(await managedDb.select().from(companySettings)).toEqual([])
      const rows = await withCompany(managedDb, B, (tx) => tx.select().from(companySettings))
      expect(rows.map((row) => row.companyId)).toEqual([B])
      expect(await tablesWithoutForcedRls(managedOwnerDb)).toEqual([])
    } finally {
      await Promise.all([managedDb.$client.end(), managedOwnerDb.$client.end()])
    }
  } finally {
    await empty.drop()
    await queryOnce(database.superuserUrl, `drop role if exists ${owner.name}`)
  }
})

test('migrate refuses a role it does not know and a missing role', async () => {
  const unknown = [...roles, { name: 'postgres', password: 'x' }] as unknown as typeof roles
  await expect(migrate(ownerUrl, unknown)).rejects.toThrow('Unknown database role')
  await expect(migrate(ownerUrl, roles.slice(1))).rejects.toThrow(`A password is needed for the role ${roles[0]?.name}`)
})

test('migrate refuses a password that is not printable ASCII', async () => {
  const message = 'The password of a database role must be printable ASCII'
  for (const password of ['pass\u200bword', 'pass word', 'caf\u00e9', 'password\n', '']) {
    const changed = roles.map((role) => ({ ...role, password }))
    await expect(migrate(ownerUrl, changed)).rejects.toThrow(message)
  }
  // It is refused before anything connects: nothing listens at this address.
  const oneBad = roles.map((role, index) => (index === 2 ? { ...role, password: 'caf\u00e9' } : role))
  await expect(migrate('postgres://reimbear_owner@127.0.0.1:1/none', oneBad)).rejects.toThrow(message)
})
