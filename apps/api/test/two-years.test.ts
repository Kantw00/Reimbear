import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'
import { addReports, type LargeCompany, NEIGHBOURS, seedTwoYears } from './support/two-years.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let company: LargeCompany

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  company = await seedTwoYears(superDb)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

async function rowsOf(query: ReturnType<typeof sql>) {
  return (await superDb.execute<Record<string, unknown>>(query)).rows
}

async function get(person: string, url: string) {
  const { cookie } = await seedSession(superDb, person, 'password+totp')
  const answer = await server.call('GET', `/api${url}`, { cookie, company: company.id })
  return { status: answer.statusCode, body: answer.json() }
}

test('the company has two years behind it, and thirty others are beside it', async () => {
  const count = (table: string) => sql.raw(`(select count(*)::int from ${table} where company_id = '${company.id}')`)
  expect(
    await rowsOf(sql`select
      ${count('auth.membership')} as people, ${count('app.team')} as teams, ${count('app.report')} as reports,
      (select count(*)::int from app.expense where company_id = ${company.id} and report_id is not null) as expenses,
      ${count('app.mileage_trip')} as trips, ${count('app.export')} as exports,
      ${count('app.payment_batch')} as payments, ${count('app.notice')} as notices,
      ${count('app.audit_event')} as events, ${count('app.setting_change')} as changes,
      (select count(*)::int from auth.company where id <> ${company.id}) as others`),
  ).toEqual([
    {
      // Two of them have left.
      people: 52,
      teams: 6,
      reports: 900,
      expenses: 5000,
      trips: 400,
      exports: 20,
      payments: 24,
      notices: 30_000,
      events: 60_000,
      changes: 300,
      others: NEIGHBOURS,
    },
  ])
  const states = await rowsOf(
    sql`select distinct state from app.report where company_id = ${company.id} order by state`,
  )
  expect(states.map(({ state }) => state)).toEqual([
    'approved',
    'draft',
    'exported',
    'reimbursed',
    'reviewed',
    'submitted',
  ])
})

// The rows are written without the triggers and the references, which would take minutes.
test('its rows keep the references of the database', async () => {
  const references = await rowsOf(sql`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      (select string_agg(format('c.%I = p.%I', a.attname, b.attname), ' and ')
        from unnest(c.conkey, c.confkey) as k (child, parent)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.child
        join pg_attribute b on b.attrelid = c.confrelid and b.attnum = k.parent) as matches,
      (select string_agg(format('c.%I is not null', a.attname), ' and ')
        from unnest(c.conkey) as k (child)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.child) as held
    from pg_constraint c where c.contype = 'f' and c.connamespace in ('app'::regnamespace, 'auth'::regnamespace)`)
  expect(references.length).toBeGreaterThan(50)
  for (const { child, parent, matches, held } of references) {
    const orphans = sql.raw(
      `select 1 from ${child} c where ${held} and not exists (select from ${parent} p where ${matches}) limit 1`,
    )
    expect(await rowsOf(orphans), `${child} to ${parent}`).toEqual([])
  }
})

test('its amounts add up, from the lines to what was paid', async () => {
  expect(
    await rowsOf(sql`select r.number from app.report r where r.state <> 'draft' and r.total is distinct from (
      select sum(e.company_amount) from app.expense e where e.company_id = r.company_id and e.report_id = r.id)`),
  ).toEqual([])
  expect(
    await rowsOf(sql`select e.id from app.expense e
      join app.report r on r.company_id = e.company_id and r.id = e.report_id
      join app.expense_line l on l.company_id = e.company_id and l.expense_id = e.id
      group by e.company_id, e.id, r.state
      having sum(l.gross) <> e.amount
        or r.state in ('reviewed', 'exported', 'reimbursed') and sum(l.booked_gross) is distinct from e.company_amount`),
  ).toEqual([])
  expect(
    await rowsOf(sql`select p.id from app.payment p where p.amount is distinct from (
      select sum(i.amount) from app.payment_item i where i.company_id = p.company_id and i.payment_id = p.id)`),
  ).toEqual([])
})

test('the product reads what is encrypted, hashed or kept as JSON in it', async () => {
  const { admin, accountant, manager } = company
  expect(await get(admin, '/audit-events/check')).toEqual({ status: 200, body: { ok: true } })
  expect((await get(accountant, '/payments/ready')).body).toMatchObject({ problems: [] })
  const { body } = await get(accountant, '/exports?limit=1')
  const { cookie } = await seedSession(superDb, accountant, 'password+totp')
  const file = await server.call('GET', `/api/exports/${body.exports[0].id}/file?format=csv`, {
    cookie,
    company: company.id,
  })
  expect(file.statusCode).toBe(200)
  expect(file.body.split('\n').length).toBeGreaterThan(200)
  // What came back is shown to whoever decided on it as it was sent.
  const [returned] = await rowsOf(sql`select a.report_id, a.actor_id from app.approval a
    where a.company_id = ${company.id} and a.decision = 'correction' limit 1`)
  expect((await get(String(returned?.actor_id), `/reports/${returned?.report_id}`)).body).toMatchObject({
    asSentInRound: 1,
  })
  expect((await get(manager, '/approvals')).body.reports.length).toBeGreaterThan(0)
})

test('more reports can wait for a step, for a change that uses them up', async () => {
  const ids = await addReports(superDb, company, { state: 'submitted', owners: [company.employee], size: 1, count: 3 })
  const { body } = await get(company.manager, '/approvals?limit=3')
  expect(body.reports.map(({ id }: { id: string }) => id).sort()).toEqual([...ids].sort())
  expect(body.reports.every(({ flagged }: { flagged: boolean }) => !flagged)).toBe(true)
})
