import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, inject, test, vi } from 'vitest'
import { startBackgroundWork } from '../src/background.ts'
import { type Config, loadConfig } from '../src/config.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { withCompany } from '../src/db/with-company.ts'
import { createOutbox, type Job, type Outbox } from '../src/jobs/outbox.ts'
import type { QueueOptions } from '../src/jobs/queue.ts'
import { runDyingWorker } from './support/dying-worker.ts'
import { rightsOf } from './support/identity-catalog.ts'
import { mailboxAt } from './support/mailpit.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'
import { key, valid } from './valid-env.ts'

const FAST = { pollingIntervalSeconds: 0.5, retryDelaySeconds: 1, expireInSeconds: 2, superviseIntervalSeconds: 1 }
/** The times of an installation, except that a worker looks for jobs more often. */
const REAL_TIMES = { pollingIntervalSeconds: 0.5 }

const A = '0193b3a0-7c1e-7000-8000-00000000000a'
const B = '0193b3a0-7c1e-7000-8000-00000000000b'
const denied = { cause: { code: '42501' } }

const log = { error: vi.fn() }

let database: TestDatabase
let db: Db
let authDb: Db
let superDb: Db
let config: Config
let outbox: Outbox
let work: Awaited<ReturnType<typeof startBackgroundWork>> | undefined

async function start(queueOptions: QueueOptions = FAST): Promise<void> {
  work = await startBackgroundWork({ config, outbox, log, queueOptions })
  // The first pass has started by itself. Once it has ended, only the test hands rows over.
  await outbox.dispatch()
}

const receipt = (companyId = A) =>
  ({ kind: 'receipt.prepare' as const, companyId, receiptId: randomUUID() }) satisfies Job
const reading = (): Job => ({ kind: 'reading.run', companyId: A, readingId: randomUUID() })
/** Queues a job as a route does: in a transaction of the business role. */
const queueJob = (job: Job, options?: { priority?: number }) =>
  withCompany(db, job.companyId, (tx) => outbox.queueJob(tx, job, options))
const storedJobs = () => rawRows(superDb, 'pgboss.job')

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  config = loadConfig({
    ...valid,
    AUTH_DATABASE_URL: database.authUrl,
    JOBS_DATABASE_URL: database.jobsUrl,
    SMTP_URL: inject('mail').smtpUrl,
  })
})

afterAll(async () => {
  await work?.stop()
  await Promise.all([db, authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

// Each test has its own outbox, because a handler stays with the outbox that it was given to.
beforeEach(async () => {
  await work?.stop()
  work = undefined
  await superDb.execute(sql`delete from auth.outbox`)
  await superDb.execute(
    sql`do $$ begin if to_regclass('pgboss.job') is not null then delete from pgboss.job; end if; end $$`,
  )
  outbox = createOutbox(authDb, key, log)
  log.error.mockClear()
})

test('a job queued in a transaction that fails never runs, and one that is committed does', async () => {
  const seen: Job[] = []
  outbox.handleJob('receipt.prepare', async (job) => void seen.push(job))
  await start()
  const change = withCompany(db, A, async (tx) => {
    await outbox.queueJob(tx, receipt())
    throw new Error('the change is refused')
  })
  await expect(change).rejects.toThrow('the change is refused')
  expect(await rawRows(superDb, 'auth.outbox')).toEqual([])

  const kept = receipt()
  await queueJob(kept)
  expect(await outbox.dispatch()).toBe(1)
  await expect.poll(() => seen).toEqual([kept])
  expect(await storedJobs()).toHaveLength(1)
})

test('a job whose worker died runs again', { timeout: 45_000 }, async () => {
  const job = receipt()
  await queueJob(job)
  expect(await runDyingWorker(database, FAST)).toBe('SIGKILL')
  expect(await storedJobs()).toEqual([expect.objectContaining({ name: 'receipt.prepare', state: 'active' })])

  const seen: [Job, number][] = []
  outbox.handleJob('receipt.prepare', async (again, attempt) => void seen.push([again, attempt.number]))
  await start()
  await expect.poll(() => seen, { timeout: 30_000 }).toEqual([[job, 2]])
})

test('the business role writes to the outbox and reaches nothing else of the identity schema', async () => {
  const tables = await superDb.execute<{ name: string }>(
    sql`select 'auth.' || quote_ident(relname) as name from pg_class
      where relnamespace = 'auth'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')`,
  )
  const names = tables.rows.map((table) => table.name)
  expect(await rightsOf(superDb, 'reimbear_app', names)).toEqual(['auth.outbox: INSERT'])
  const callable = await superDb.execute(sql`
    select proname from pg_proc
    where pronamespace = 'auth'::regnamespace and has_function_privilege('reimbear_app', oid, 'execute')`)
  expect(callable.rows).toEqual([])
  expect(
    (await superDb.execute(sql`select has_schema_privilege('reimbear_app', 'auth', 'create') as able`)).rows,
  ).toEqual([{ able: false }])

  await queueJob(receipt())
  const refused = [
    ...names.map((name) => sql.raw(`select 1 from ${name}`)),
    sql`insert into auth.outbox (kind, payload_encrypted) values ('job', 'x') returning id`,
    sql`update auth.outbox set dispatched_at = now()`,
    sql`delete from auth.outbox`,
    sql`insert into auth.company (id, name) values (${randomUUID()}, 'Company C')`,
    sql`create table auth.mine (id int)`,
  ]
  for (const statement of refused) {
    await expect(withCompany(db, A, (tx) => tx.execute(statement))).rejects.toMatchObject(denied)
  }
  expect(await rawRows(superDb, 'auth.outbox')).toHaveLength(1)
})

test('an email queued by a business transaction arrives', async () => {
  const to = `x@${randomUUID()}.example`
  const data = { companyName: 'Acme', inviterName: 'Ada', link: 'https://reimbear.example/invitation#token' }
  const mailbox = mailboxAt(inject('mail').apiUrl)
  await start()
  await withCompany(db, A, (tx) => outbox.queueEmail(tx, { to, locale: 'fr', template: 'invitation', data }))
  await outbox.dispatch()
  await expect.poll(() => mailbox.count(to)).toBe(1)
})

test('a reading is tried again after 30, 120 and 600 seconds, and its handler knows the last attempt', async () => {
  const seen: { number: number; last: boolean }[] = []
  outbox.handleJob('reading.run', async (_, { number, last }) => {
    seen.push({ number, last })
    throw Object.assign(new Error('no answer about Chloé'), { code: 'ETIMEDOUT' })
  })
  await start(REAL_TIMES)
  const queued = reading()
  await queueJob(queued)
  await outbox.dispatch()

  const waits: number[] = []
  for (let attempt = 1; attempt <= 3; attempt++) {
    // A failed job gets its wait in a second statement.
    await expect.poll(async () => (await waitingJob())?.wait).toBe([30, 120, 600][attempt - 1])
    waits.push(Number((await waitingJob())?.wait))
    // The first wait is there after the first statement already, and the second one would put it back after this test
    // took it away. So the wait of this attempt, and no later one, is taken away until a worker has the job.
    await expect
      .poll(async () => {
        await superDb.execute(
          sql`update pgboss.job set start_after = now() where state = 'retry' and retry_count = ${attempt - 1}`,
        )
        return seen.length
      })
      .toBe(attempt + 1)
  }
  await expect.poll(async () => (await storedJobs())[0]?.state).toBe('failed')
  expect(waits).toEqual([30, 120, 600])
  expect(seen).toEqual([
    { number: 1, last: false },
    { number: 2, last: false },
    { number: 3, last: false },
    { number: 4, last: true },
  ])
  const [job] = await storedJobs()
  const about = { job: job?.id, kind: 'reading.run', code: 'ETIMEDOUT' }
  expect(log.error.mock.calls).toEqual([
    ...Array.from({ length: 3 }, () => [about, 'A job failed. It is tried again later']),
    [about, 'A job failed and is given up. It is not tried again'],
  ])
  expect(JSON.stringify(job)).not.toContain('Chloé')
})

/** The one job that waits for its next attempt, and how long it waits, to the nearest ten seconds. */
async function waitingJob(): Promise<{ wait: number } | undefined> {
  const { rows } = await superDb.execute<{ wait: number }>(sql`
    select (round(extract(epoch from start_after - now()) / 10) * 10)::float8 as wait
    from pgboss.job where state = 'retry'`)
  return rows[0]
}

test('300 files of one person hold back another company by two jobs at most', { timeout: 60_000 }, async () => {
  const done: string[] = []
  const everythingIsHandedOver = Promise.withResolvers<void>()
  outbox.handleJob('receipt.prepare', async (job) => {
    await everythingIsHandedOver.promise
    done.push(job.companyId)
  })
  await start({ pollingIntervalSeconds: 0.5 })
  for (let waiting = 0; waiting < 300; waiting++) await queueJob(receipt(A), { priority: -waiting })
  await queueJob(receipt(B), { priority: 0 })
  // Once, as a route does. The rows are more than one claim takes.
  outbox.dispatchSoon()
  const waiting = async () => (await rawRows(superDb, 'auth.outbox')).filter((row) => !row.dispatched_at).length
  await expect.poll(waiting, { timeout: 15_000 }).toBe(0)
  everythingIsHandedOver.resolve()
  await expect.poll(() => done.includes(B)).toBe(true)
  expect(done.indexOf(B)).toBeLessThanOrEqual(2)
  // The others wait their turn, and none is lost.
  await expect.poll(() => done.length, { timeout: 40_000 }).toBe(301)
})

test('receipts are prepared one at a time and readings run four at a time', async () => {
  const running = { 'receipt.prepare': 0, 'reading.run': 0 }
  const most = { 'receipt.prepare': 0, 'reading.run': 0 }
  let ended = 0
  const busy = async (job: Job) => {
    most[job.kind] = Math.max(most[job.kind], ++running[job.kind])
    // Long enough for each worker to look for a job meanwhile.
    await sleep(700)
    running[job.kind]--
    ended++
  }
  outbox.handleJob('receipt.prepare', busy)
  outbox.handleJob('reading.run', busy)
  await start({ pollingIntervalSeconds: 0.5 })
  for (const job of [receipt(), receipt(), receipt(), ...Array.from({ length: 8 }, reading)]) await queueJob(job)
  await outbox.dispatch()
  await expect.poll(() => ended).toBe(11)
  expect(most).toEqual({ 'receipt.prepare': 1, 'reading.run': 4 })
})

test('a job is told to end before its time is over, and one that does not is left behind', async () => {
  const stuck = receipt()
  const next = receipt()
  const seen: Job[] = []
  let told = 0
  outbox.handleJob('receipt.prepare', async (job, { signal }) => {
    if (job.receiptId === next.receiptId) return void seen.push(job)
    signal.addEventListener('abort', () => told++)
    await new Promise(() => {})
  })
  await start({ ...FAST, retryDelaySeconds: 60 })
  await queueJob(stuck, { priority: 1 })
  await queueJob(next)
  await outbox.dispatch()
  await expect.poll(() => seen).toEqual([next])
  expect(told).toBe(1)
  const waiting = (await storedJobs()).filter((job) => job.state === 'retry')
  expect(waiting).toHaveLength(1)
  expect(JSON.stringify(waiting[0]?.output)).toContain('TIMED_OUT')
  expect(log.error.mock.calls).toEqual([
    [
      { job: waiting[0]?.id, queue: 'receipt.prepare', code: 'TIMED_OUT' },
      'A job did not end in time and is left behind',
    ],
  ])
})

test('a job that a stop cuts short is told so, and runs again', async () => {
  const started = Promise.withResolvers<void>()
  const attempts: number[] = []
  outbox.handleJob('reading.run', async (_, { number, signal }) => {
    attempts.push(number)
    if (number > 1) return
    started.resolve()
    await once(signal, 'abort')
    throw signal.reason
  })
  await start({ ...FAST, expireInSeconds: 30, stopTimeoutSeconds: 1 })
  await queueJob(reading())
  await outbox.dispatch()
  await started.promise
  await work?.stop()
  const [job] = await storedJobs()
  expect(job?.state).toBe('retry')
  expect(log.error).toHaveBeenCalledWith({ jobs: [job?.id] }, expect.any(String))
  await start()
  await expect.poll(() => attempts).toEqual([1, 2])
})

test('a job waits for its handler, which may come after the queue', async () => {
  await start()
  const job = reading()
  await queueJob(job)
  expect(await outbox.dispatch()).toBe(1)
  expect(await storedJobs()).toEqual([expect.objectContaining({ name: 'reading.run', state: 'created' })])
  const seen: Job[] = []
  outbox.handleJob('reading.run', async (item) => void seen.push(item))
  await expect.poll(() => seen).toEqual([job])
})

test('a priority that is not a whole number is refused', async () => {
  const change = withCompany(db, A, (tx) => outbox.queueJob(tx, receipt(), { priority: 0.5 }))
  await expect(change).rejects.toThrow('The priority of a job must be a whole number')
})
