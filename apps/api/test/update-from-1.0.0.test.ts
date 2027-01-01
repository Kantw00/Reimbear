import { createHash, randomUUID } from 'node:crypto'
import { cpSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { migrate } from '../src/db/migrate.ts'
import { seedSession } from './support/identity.ts'
import { cellsOf } from './support/journey.ts'
import { transfersOf } from './support/payments.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

// Three companies as version 1.0.0 left them, in Switzerland, France and Germany, with all that it answered about them.
// test/fixtures/v1.0.0/SOURCE.md says how both were made. After the update they find every number as it was.

// The archive of the receipts writes the time of each file in the time zone of the server, so the same receipts give
// another archive elsewhere. The answers that are kept were made in this zone: SOURCE.md says so too.
process.env.TZ = 'Europe/Paris'

const KEPT = join(import.meta.dirname, 'fixtures', 'v1.0.0')
const MIGRATIONS = join(import.meta.dirname, '..', 'src', 'db', 'migrations')
/** The last migration of version 1.0.0. */
const LAST = '0015_measured_trips.sql'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Answer = { company: string; who: string; url: string; status: number; type: string; body: Json }
const kept = (name: string) => JSON.parse(readFileSync(join(KEPT, name), 'utf8'))
const { madeAt, people, answers } = kept('answers.json') as {
  madeAt: string
  people: { company: string; who: string; id: string }[]
  answers: Answer[]
}

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase({ empty: true })
  const owner = new pg.Client({ connectionString: database.ownerUrl })
  await owner.connect()
  try {
    await owner.query(
      'create table public.schema_migration (name text primary key, applied_at timestamptz default now())',
    )
    const files = readdirSync(MIGRATIONS).filter((file) => file.endsWith('.sql') && file <= LAST)
    for (const file of files.sort()) {
      await owner.query(readFileSync(join(MIGRATIONS, file), 'utf8'))
      await owner.query('insert into public.schema_migration (name) values ($1)', [file])
    }
  } finally {
    await owner.end()
  }
  superDb = createDb(database.superuserUrl)
  await restore()
  await migrate(database.ownerUrl, database.roles)
  server = await startTestServer(database)
  cpSync(join(KEPT, 'files'), server.env.FILES_DIR ?? '', { recursive: true })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

// The day of the answers, which some of them depend on. The timers of the database driver and of the server go on.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date(madeAt) }))
afterEach(() => void vi.useRealTimers())

/** Writes the rows of version 1.0.0 into its tables, as a backup does: without the triggers. */
async function restore(): Promise<void> {
  const tables = kept('database.json') as Record<string, object[]>
  await superDb.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = 'replica'`)
    for (const [table, rows] of Object.entries(tables)) {
      const name = sql.raw(table)
      // A migration can have written rows itself.
      await tx.execute(sql`delete from ${name}`)
      await tx.execute(
        sql`insert into ${name} select * from jsonb_populate_recordset(null::${name}, ${JSON.stringify(rows)}::jsonb)`,
      )
    }
  })
}

let clients = 0
/** Everybody of a company, by name, each with a new session: theirs of then has ended. */
async function everybodyOf(company: string) {
  const { rows } = await superDb.execute<{ id: string }>(
    sql`select company_id as id from app.company_settings where country = ${company}`,
  )
  const companyId = rows[0]?.id ?? ''
  const actors = new Map<string, Awaited<ReturnType<typeof actor>>>()
  async function actor(id: string) {
    const { cookie } = await seedSession(superDb, id, 'password+totp')
    const ask = (method: string, url: string, body?: unknown) => {
      clients += 1
      const ip = `10.8.${clients >> 8}.${clients & 255}`
      return server.call(method, `/api${url}`, { cookie, company: companyId, body, ip })
    }
    const must = async (method: string, url: string, body?: unknown) => {
      const answer = await ask(method, url, body)
      if (answer.statusCode >= 300) throw new Error(`Refused: ${method} ${url} ${answer.body}`)
      return answer.body === '' ? null : answer.json()
    }
    return { id, ask, must }
  }
  for (const { who, id } of people.filter((one) => one.company === company)) actors.set(who, await actor(id))
  const person = (who: string) => {
    const found = actors.get(who)
    if (!found) throw new Error(`Nobody is called ${who}`)
    return found
  }
  return { companyId, person }
}

/** What an answer gained, and where it differs, by the names that lead there. */
function compare(before: Json, after: Json | undefined, at = ''): { gained: string[]; differs: string[] } {
  const none = { gained: [], differs: [] }
  const isObject = (value: Json | undefined) => typeof value === 'object' && value !== null
  if (!isObject(before) || !isObject(after) || Array.isArray(before) !== Array.isArray(after)) {
    if (before === after) return none
    return { gained: [], differs: [`${at}: ${JSON.stringify(before)} is ${JSON.stringify(after)}`] }
  }
  const [then, now] = [before, after] as Record<string, Json>[]
  const isList = Array.isArray(before)
  const parts = Object.keys({ ...then, ...now }).map((key) => {
    const place = isList ? `${at}[]` : `${at}.${key}`
    const [old, recent] = [then?.[key], now?.[key]]
    if (old !== undefined) return compare(old, recent, place)
    // Another item in a list is no new field.
    return isList ? { gained: [], differs: [`${place}: one more`] } : { gained: [place], differs: [] }
  })
  return { gained: parts.flatMap((part) => part.gained), differs: parts.flatMap((part) => part.differs) }
}

/** What the answers have since 1.1, by where they have it. Nothing else differs, and no answer lost a field. */
const NEW_FIELDS = [
  '/accounting-settings .body.distanceUnit',
  '/accounting-settings .body.taxMode',
  '/accounting-settings .body.timeZone',
  '/approvals .body.reports[].notChecked',
  '/bank-account .body.confirmed.national',
  '/bank-account .body.pending.national',
  '/bank-accounts/pending .body.accounts[].national',
  '/companies/current .body.distanceUnit',
  '/companies/current .body.taxMode',
  '/companies/current .body.timeZone',
  '/company-account .body.confirmed.national',
  '/expenses .body.expenses[].ask',
  '/expenses .body.expenses[].bookedOn',
  '/expenses .body.expenses[].city',
  '/expenses .body.expenses[].cityId',
  '/expenses .body.expenses[].departsOn',
  '/expenses .body.expenses[].distanceKm',
  '/expenses .body.expenses[].fromCity',
  '/expenses .body.expenses[].fromCityId',
  '/expenses .body.expenses[].meal',
  '/expenses .body.expenses[].nights',
  '/expenses .body.expenses[].people',
  '/expenses .body.expenses[].policy',
  '/expenses .body.expenses[].toCity',
  '/expenses .body.expenses[].toCityId',
  '/expenses .body.expenses[].travelsBy',
  '/expenses/{id} .body.ask',
  '/expenses/{id} .body.bookedOn',
  '/expenses/{id} .body.city',
  '/expenses/{id} .body.cityId',
  '/expenses/{id} .body.departsOn',
  '/expenses/{id} .body.distanceKm',
  '/expenses/{id} .body.fromCity',
  '/expenses/{id} .body.fromCityId',
  '/expenses/{id} .body.meal',
  '/expenses/{id} .body.nights',
  '/expenses/{id} .body.people',
  '/expenses/{id} .body.policy',
  '/expenses/{id} .body.toCity',
  '/expenses/{id} .body.toCityId',
  '/expenses/{id} .body.travelsBy',
  '/payments .body.batches[].hasApostrophes',
  '/payments .body.batches[].payments[].way',
  '/payments/ready .body.hasBankFile',
  '/payments/ready .body.people[].way',
  '/reports/{id} .body.expenses[].ask',
  '/reports/{id} .body.expenses[].bookedOn',
  '/reports/{id} .body.expenses[].city',
  '/reports/{id} .body.expenses[].cityId',
  '/reports/{id} .body.expenses[].departsOn',
  '/reports/{id} .body.expenses[].distanceKm',
  '/reports/{id} .body.expenses[].fromCity',
  '/reports/{id} .body.expenses[].fromCityId',
  '/reports/{id} .body.expenses[].meal',
  '/reports/{id} .body.expenses[].nights',
  '/reports/{id} .body.expenses[].people',
  '/reports/{id} .body.expenses[].policy',
  '/reports/{id} .body.expenses[].toCity',
  '/reports/{id} .body.expenses[].toCityId',
  '/reports/{id} .body.expenses[].travelsBy',
  '/review .body.expenses[].policy',
]

const withoutIds = (url: string) => url.replace(/[0-9a-f-]{36}/, '{id}').replace(/\?.*/, '')

test.each(['CH', 'FR', 'DE'])(
  'a company in %s reads after the update what it read before',
  {
    timeout: 300_000,
  },
  async (company) => {
    const { person } = await everybodyOf(company)
    const asked = answers.filter((answer) => answer.company === company)
    expect(asked.filter(({ status }) => status === 200).length).toBeGreaterThan(150)
    const gained = new Set<string>()
    const differs: string[] = []
    for (const { who, url, status, type, body } of asked) {
      const answer = await person(who).ask('GET', url)
      const now = {
        ...{ status: answer.statusCode, type: String(answer.headers['content-type'] ?? '') },
        body: type.includes('json')
          ? answer.json()
          : { sha256: createHash('sha256').update(answer.rawPayload).digest('hex') },
      }
      const found = compare({ status, type, body }, now)
      for (const field of found.gained) gained.add(`${withoutIds(url)} ${field}`)
      differs.push(...found.differs.map((difference) => `${who} ${url} ${difference}`))
    }
    expect(differs).toEqual([])
    expect([...gained].sort()).toEqual(NEW_FIELDS)
  },
)

// The draft is 10.81 at the standard rate. Its VAT is 10.81 x 8.1 / 108.1 = 0.81 in Switzerland, 10.81 x 10 / 110 = 0.98
// for a meal in France, and 10.81 x 19 / 119 = 1.73 in Germany.
test.each([
  ['CH', 'CHF', 'CH9300762011623852957', ['8.10', '10.00', '0.81']],
  ['FR', 'EUR', 'FR1420041010050500013M02606', ['10,00', '9,83', '0,98']],
  ['DE', 'EUR', 'DE02120300000000202051', ['19,00', '9,08', '1,73']],
] as const)(
  'and a company in %s goes on where it was, to the bank file',
  {
    timeout: 120_000,
  },
  async (country, currency, iban, [rate, net, vat]) => {
    const { companyId, person } = await everybodyOf(country)
    const [olga, marc, alan] = [person('Olga'), person('Marc'), person('Alan')]
    const reportOf = async (title: string) => {
      const { rows } = await superDb.execute<{ id: string; version: number; state: string }>(
        sql`select id, version, state from app.report where company_id = ${companyId} and title = ${title}`,
      )
      if (!rows[0]) throw new Error(`There is no report ${title}`)
      return rows[0]
    }
    const draft = await reportOf('Draft')
    const version = async () => ({ version: (await reportOf('Draft')).version })
    await olga.must('POST', `/reports/${draft.id}/submit`, { ...(await version()), explanations: [] })
    await marc.must('POST', `/approvals/${draft.id}/approve`, await version())
    const { results } = await alan.must('POST', '/review/complete', {
      reports: [{ id: draft.id, ...(await version()) }],
    })
    expect(results).toMatchObject([{ code: null }])

    // The numbers go on after the three exports of before, which had eight entries.
    const exportId = randomUUID()
    expect(await alan.must('POST', '/exports', { id: exportId, reportIds: [draft.id] })).toMatchObject({
      ...{ number: 4, firstEntry: 9, lastEntry: 9 },
    })
    const file = await alan.ask('GET', `/exports/${exportId}/file?format=csv`)
    const text = new TextDecoder(country === 'CH' ? 'utf-8' : 'windows-1252').decode(file.rawPayload)
    const total = country === 'CH' ? '10.81' : '10,81'
    expect(cellsOf(text, ['VAT rate', 'Debit', 'Credit', 'Currency'])).toEqual([
      [rate, net, '', currency],
      [rate, vat, '', currency],
      ['', '', total, currency],
    ])

    // One report that was exported before the update, of 33.00, and this one: 43.81.
    const reportIds = [(await reportOf('Exported')).id, draft.id]
    const batch = randomUUID()
    const executeOn = new Date(Date.parse(madeAt) + 3 * 86_400_000).toISOString().slice(0, 10)
    await alan.must('POST', '/payments', { id: batch, executeOn, reportIds, byHand: [] })
    const xml = (await alan.ask('GET', `/payments/${batch}/file`)).body
    expect(transfersOf(xml)).toMatchObject([{ iban, amount: '43.81' }])
    expect(xml).toContain(`<InstdAmt Ccy="${currency}">43.81</InstdAmt>`)
    // The payment that was prepared before the update is closed like any other.
    const { batches } = await alan.must('GET', '/payments')
    const open = batches.filter(({ state }: { state: string }) => state === 'prepared')
    expect(open).toHaveLength(2)
    for (const { id } of open) await alan.must('POST', `/payments/${id}/reimbursed`)
    for (const title of ['Draft', 'Exported', 'Prepared']) expect((await reportOf(title)).state).toBe('reimbursed')
    expect(await person('Ada').must('GET', '/audit-events/check')).toEqual({ ok: true })
  },
)
