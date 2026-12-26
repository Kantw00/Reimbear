import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { buildServer } from '../src/server.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type Colleague, type ReportCompany, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// What one person can make grow, and where it ends. The limits of expenses, reports that are sent, pictures and receipts
// have their own tests.

const SHARED = { name: 'probe', max: 3, windowSeconds: 3_600 }

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Every test has a company of its own. */
let acme: ReportCompany

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, {
    beforeReady: (app) => {
      const config = { access: 'member', personLimit: SHARED } as const
      app.get('/api/probe', { config }, async () => ({}))
      app.post('/api/probe/one', { config }, async () => ({}))
      app.post('/api/probe/two', { config }, async () => ({}))
    },
  })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  acme = await reportCompany(superDb, server.call)
})

const post = (who: Colleague, url: string, body?: object) => answerOf(who.call('POST', url, body))
const tooMany = { status: 429, body: { code: 'RATE_LIMITED', retryAfter: expect.any(Number) } }

describe('the limit of a route for one person', () => {
  test('counts what changes something, on all the routes that share it', async () => {
    const { olga, marc } = acme
    for (const url of ['/probe/one', '/probe/two', '/probe/one']) expect((await post(olga, url)).status).toBe(200)
    expect(await post(olga, '/probe/two')).toEqual(tooMany)
    expect((await olga.call('GET', '/probe')).statusCode).toBe(200)
    // Neither a colleague behind the same address, nor somebody else in another company.
    expect((await post(marc, '/probe/two')).status).toBe(200)
    const other = await reportCompany(superDb, server.call)
    expect((await post(other.olga, '/probe/one')).status).toBe(200)
  })

  test('needs a route that knows the person', async () => {
    const app = await buildServer(loadConfig(server.env))
    const config = { access: 'session', personLimit: SHARED } as const
    expect(() => app.post('/api/probe/none', { config }, async () => ({}))).toThrow('counts per person')
    await app.close()
  })
})

describe('what stays for good ends somewhere', () => {
  const full = { status: 409, body: { code: 'LIMIT_REACHED' } }

  test('fifty vehicles of one person, those included that are archived', async () => {
    const { olga, eli } = acme
    await superDb.execute(sql`
      insert into app.vehicle (company_id, owner_id, name, registration, kind, archived_at)
      select ${acme.id}, ${olga.id}, 'Car ' || n, 'GE ' || n, 'car', case when n > 5 then now() end
      from generate_series(1, 49) as n`)
    const car = () => ({ id: randomUUID(), name: 'Car', registration: 'GE 1', kind: 'car' })
    const last = car()
    expect((await post(olga, '/vehicles', last)).status).toBe(201)
    expect(await post(olga, '/vehicles', car())).toEqual(full)
    expect((await post(olga, '/vehicles', last)).status).toBe(200)
    expect((await post(eli, '/vehicles', car())).status).toBe(201)
  })

  test.each([
    ['5,000 projects', '/projects', sql`insert into app.project (company_id, name)`, 5_000, sql``],
    ['500 categories', '/categories', sql`insert into app.category (company_id, name, position)`, 500, sql`, n`],
    ['500 teams', '/teams', sql`insert into app.team (company_id, name)`, 500, sql``],
  ])('%s of a company', async (_, url, insert, most, more) => {
    // The first one of a company brings what it starts with.
    expect((await post(acme.adam, url, { id: randomUUID(), name: 'First' })).status).toBe(201)
    const table = sql.raw(`app.${{ '/projects': 'project', '/categories': 'category', '/teams': 'team' }[url]}`)
    await superDb.execute(sql`${insert} select ${acme.id}, 'Name ' || n ${more} from generate_series(
      1, ${most}::int - 1 - (select count(*)::int from ${table} where company_id = ${acme.id})
    ) as n`)
    const last = { id: randomUUID(), name: 'Last' }
    expect((await post(acme.adam, url, last)).status).toBe(201)
    expect(await post(acme.adam, url, { id: randomUUID(), name: 'One more' })).toEqual(full)
    expect((await post(acme.adam, url, last)).status).toBe(200)
  })

  test('500 comments on one report', async () => {
    const { olga } = acme
    const [id, other] = [randomUUID(), randomUUID()]
    for (const each of [id, other]) await olga.call('POST', '/reports', { id: each, title: 'Lyon', expenseIds: [] })
    await superDb.execute(sql`
      insert into app.report_comment (company_id, report_id, author_id, body)
      select ${acme.id}, ${id}, ${olga.id}, 'Comment ' || n from generate_series(1, 499) as n`)
    const last = { id: randomUUID(), body: 'The last' }
    expect((await post(olga, `/reports/${id}/comments`, last)).status).toBe(201)
    expect(await post(olga, `/reports/${id}/comments`, { body: 'One more' })).toEqual({
      status: 409,
      body: { code: 'COMMENTS_FULL' },
    })
    expect((await post(olga, `/reports/${id}/comments`, last)).status).toBe(200)
    expect((await post(olga, `/reports/${other}/comments`, { body: 'Hello' })).status).toBe(201)
  })

  test('sixty new reports of one person in an hour', async () => {
    const draft = () => ({ id: randomUUID(), title: 'Lyon', expenseIds: [] })
    for (let count = 0; count < 60; count++) expect((await post(acme.olga, '/reports', draft())).status).toBe(201)
    expect(await post(acme.olga, '/reports', draft())).toEqual(tooMany)
  })
})
