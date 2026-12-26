import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { type Queue, startQueue } from '../src/jobs/queue.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'

let database: TestDatabase
let superDb: Db
let queue: Queue

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  // The times are the real ones: this is what an installation runs with.
  queue = await startQueue(database.jobsUrl, { error: vi.fn() })
})

afterAll(async () => {
  await queue?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

test('an email is tried again for at least two days, and at least once an hour', async () => {
  const id = randomUUID()
  await queue.send('email', { id, payload: 'payload' })
  const job = (await rawRows(superDb, 'pgboss.job')).find((candidate) => candidate.id === id)
  expect(job).toMatchObject({ retry_backoff: true, retry_delay_max: 3600 })

  // Before its nth retry a job waits for the delay, doubled n - 1 times, and for up to as long again at random.
  let shortest = 0
  for (let retry = 1; retry <= Number(job?.retry_limit); retry++) {
    shortest += Math.min(Number(job?.retry_delay_max), Number(job?.retry_delay) * 2 ** Math.min(retry - 1, 15))
  }
  expect(shortest).toBeGreaterThanOrEqual(2 * 24 * 60 * 60)
})

test('a setting that changed reaches a queue that exists already', async () => {
  const settings = async () => {
    const [row] = (await rawRows(superDb, 'pgboss.queue')).filter((candidate) => candidate.name === 'email')
    return { retry_limit: row?.retry_limit, expire_seconds: row?.expire_seconds }
  }
  const current = await settings()
  // What an older version left.
  await superDb.execute(sql`update pgboss.queue set retry_limit = 3, expire_seconds = 7 where name = 'email'`)
  const restarted = await startQueue(database.jobsUrl, { error: vi.fn() })
  await restarted.stop()
  expect(await settings()).toEqual(current)
})

test('a finished job is deleted within the hour that follows its first day', async () => {
  const [old, recent] = [randomUUID(), randomUUID()]
  for (const id of [old, recent]) await queue.send('email', { id, payload: 'payload' })
  const finish = (id: string, age: string) =>
    superDb.execute(sql`
      update pgboss.job set state = 'completed', started_on = now() - ${age}::interval,
        completed_on = now() - ${age}::interval
      where id = ${id}`)
  await finish(old, '24 hours 1 minute')
  await finish(recent, '23 hours')
  await superDb.execute(sql`update pgboss.queue set maintain_on = now() - interval '61 minutes'`)

  // Another server, which looks for such work at once instead of after a minute.
  const other = await startQueue(database.jobsUrl, { error: vi.fn() }, { superviseIntervalSeconds: 1 })
  onTestFinished(() => other.stop())
  const kept = async () => (await rawRows(superDb, 'pgboss.job')).map((job) => job.id)
  await expect.poll(kept).not.toContain(old)
  expect(await kept()).toContain(recent)
})
