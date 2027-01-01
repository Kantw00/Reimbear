import { createHash, randomUUID } from 'node:crypto'
import { cpSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { createDb, type Db } from '../../src/db/client.ts'
import { migrate } from '../../src/db/migrate.ts'
import { seedSession } from './identity.ts'
import { createTestDatabase, type TestDatabase } from './postgres.ts'
import { startTestServer } from './server.ts'

// A database as a released version left it, brought to the present one, with all that the version answered about it.

// The archive of the receipts writes the time of each file in the time zone of the server, so the same receipts give
// another archive elsewhere. The answers that are kept were made in this zone: each SOURCE.md says so too.
process.env.TZ = 'Europe/Paris'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')
const MIGRATIONS = join(import.meta.dirname, '..', '..', 'src', 'db', 'migrations')

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Answer = { company: string; who: string; url: string; status: number; type: string; body: Json }
type Body = ReturnType<typeof JSON.parse>

/**
 * Updates the database of a version before the tests of a file, and starts the server on it. `last` is the last
 * migration of that version. The tests run on the day of its answers.
 */
export function updatedFrom(version: string, last: string) {
  const folder = join(FIXTURES, `v${version}`)
  const kept = (name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8'))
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
      const files = readdirSync(MIGRATIONS).filter((file) => file.endsWith('.sql') && file <= last)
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
    cpSync(join(folder, 'files'), server.env.FILES_DIR ?? '', { recursive: true })
  })

  afterAll(async () => {
    await server?.stop()
    await superDb?.$client.end()
    await database?.drop()
  })

  // The day of the answers, which some of them depend on. The timers of the database driver and of the server go on.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date(madeAt) }))
  afterEach(() => void vi.useRealTimers())

  /** Writes the rows of that version into its tables, as a backup does: without the triggers. */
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

  /** Asks again all that somebody of a company asked then: what the answers gained, and where they differ. */
  async function askedAgain(company: string) {
    const { person } = await everybodyOf(company)
    const asked = answers.filter((answer) => answer.company === company)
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
    const answered = asked.filter(({ status }) => status === 200).length
    return { answered, gained: [...gained].sort(), differs }
  }

  /** The work on reports goes on: Olga sends them, Marc approves and Alan does the accounts. */
  async function workOf(company: string) {
    const { companyId, person } = await everybodyOf(company)
    const [olga, marc, alan] = [person('Olga'), person('Marc'), person('Alan')]
    const reportOf = async (title: string) => {
      const { rows } = await superDb.execute<{ id: string; version: number; state: string }>(
        sql`select id, version, state from app.report where company_id = ${companyId} and title = ${title}`,
      )
      if (!rows[0]) throw new Error(`There is no report ${title}`)
      return rows[0]
    }
    /**
     * Sends the draft that was left, has it approved and reviewed, and exports it. `reason` is what Olga says of each
     * warning. Without one, there is none.
     */
    const exportDraft = async (reason?: string): Promise<{ made: Body; file: Buffer }> => {
      const { id } = await reportOf('Draft')
      const version = async () => ({ version: (await reportOf('Draft')).version })
      const { expenses } = reason === undefined ? { expenses: [] } : await olga.must('GET', `/reports/${id}`)
      const explanations = expenses.flatMap((expense: Body) =>
        expense.findings.map(({ kind }: Body) => ({ expenseId: expense.id, kind, text: reason })),
      )
      await olga.must('POST', `/reports/${id}/submit`, { ...(await version()), explanations })
      await marc.must('POST', `/approvals/${id}/approve`, await version())
      const { results } = await alan.must('POST', '/review/complete', { reports: [{ id, ...(await version()) }] })
      expect(results).toMatchObject([{ code: null }])
      const exportId = randomUUID()
      const made = await alan.must('POST', '/exports', { id: exportId, reportIds: [id] })
      return { made, file: (await alan.ask('GET', `/exports/${exportId}/file?format=csv`)).rawPayload }
    }
    /** Prepares the payment of these reports, and gives what pays them: the file for the bank, or the list. */
    const pay = async (...titles: string[]): Promise<string> => {
      const reportIds: string[] = []
      for (const title of titles) reportIds.push((await reportOf(title)).id)
      const id = randomUUID()
      const executeOn = new Date(Date.parse(madeAt) + 3 * 86_400_000).toISOString().slice(0, 10)
      await alan.must('POST', '/payments', { id, executeOn, reportIds, byHand: [] })
      return (await alan.ask('GET', `/payments/${id}/file`)).body
    }
    /** Closes every payment that is prepared, and gives how many there were. */
    const closePayments = async (): Promise<number> => {
      const { batches } = await alan.must('GET', '/payments')
      const open = batches.filter(({ state }: { state: string }) => state === 'prepared')
      for (const { id } of open) await alan.must('POST', `/payments/${id}/reimbursed`)
      return open.length
    }
    return { person, reportOf, exportDraft, pay, closePayments }
  }

  return { askedAgain, workOf, server: () => server }
}

const withoutIds = (url: string) => url.replace(/[0-9a-f-]{36}/, '{id}').replace(/\?.*/, '')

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
