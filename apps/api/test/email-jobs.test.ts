import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, inject, onTestFinished, test, vi } from 'vitest'
import { startBackgroundWork } from '../src/background.ts'
import { type Config, loadConfig } from '../src/config.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { createOutbox, type Outbox } from '../src/jobs/outbox.ts'
import type { QueueOptions } from '../src/jobs/queue.ts'
import { renderEmail } from '../src/jobs/render.ts'
import { runDyingWorker } from './support/dying-worker.ts'
import { mailboxAt } from './support/mailpit.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'
import { key, valid } from './valid-env.ts'

const FAST = { pollingIntervalSeconds: 0.5, retryDelaySeconds: 1, expireInSeconds: 2, superviseIntervalSeconds: 1 }

// The mail server is shared with test files that run at the same time, so no address is used anywhere else.
const domain = `${randomUUID()}.example`
const link = 'https://reimbear.example/invitation#token'
const message = {
  to: `x@${domain}`,
  locale: 'fr',
  template: 'invitation',
  data: { companyName: 'Acme', inviterName: 'Ada', link },
} as const

const log = { error: vi.fn() }
const mailbox = mailboxAt(inject('mail').apiUrl)

let database: TestDatabase
let authDb: Db
let superDb: Db
let config: Config
let outbox: Outbox
let work: Awaited<ReturnType<typeof startBackgroundWork>>

function configWith(changes: NodeJS.ProcessEnv): Config {
  return loadConfig({
    ...valid,
    AUTH_DATABASE_URL: database.authUrl,
    JOBS_DATABASE_URL: database.jobsUrl,
    SMTP_URL: inject('mail').smtpUrl,
    ...changes,
  })
}

const queueTo = (to: string) => authDb.transaction((tx) => outbox.queueEmail(tx, { ...message, to }))

/** What the queue holds of the one job that was not there before the test. */
async function job(): Promise<Record<string, unknown> | undefined> {
  const [row] = await rawRows(superDb, 'auth.outbox')
  return (await rawRows(superDb, 'pgboss.job')).find((candidate) => candidate.id === row?.id)
}

beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  config = configWith({})
  outbox = createOutbox(authDb, key, log)
  work = await startBackgroundWork({ config, outbox, log, queueOptions: FAST })
})

afterAll(async () => {
  await work?.stop()
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

beforeEach(async () => {
  await superDb.execute(sql`delete from auth.outbox`)
  // A job that the test before left to be tried again would take the place of the one of this test.
  await superDb.execute(sql`delete from pgboss.job`)
  log.error.mockClear()
})

test('an email survives a restart', async () => {
  await queueTo(message.to)
  await outbox.dispatch()
  await work.stop()
  work = await startBackgroundWork({ config, outbox, log, queueOptions: FAST })
  await expect.poll(() => mailbox.count(message.to)).toBe(1)
  expect(await mailbox.subjectsFor(message.to)).toEqual([renderEmail(message).subject])
  expect(log.error).not.toHaveBeenCalled()
})

test('an email whose worker died is sent again', { timeout: 45_000 }, async () => {
  const to = `died@${domain}`
  await work.stop()
  await queueTo(to)
  // The child process connects the same outbox, takes the job and kills itself inside the handler: the job stays active.
  expect(await runDyingWorker(database, FAST)).toBe('SIGKILL')
  expect(await job()).toMatchObject({ state: 'active' })
  expect(await mailbox.count(to)).toBe(0)
  work = await startBackgroundWork({ config, outbox, log, queueOptions: FAST })
  await expect.poll(() => mailbox.count(to), { timeout: 30_000 }).toBe(1)
})

test('a mail server that is down is tried again', { timeout: 45_000 }, async () => {
  const to = `down@${domain}`
  await work.stop()
  const withoutMail = configWith({ SMTP_URL: 'smtp://127.0.0.1:9' })
  work = await startBackgroundWork({ config: withoutMail, outbox, log, queueOptions: FAST })
  await queueTo(to)
  await outbox.dispatch()
  await expect.poll(async () => (await job())?.retry_count).toBeGreaterThanOrEqual(1)
  // Whoever runs the server learns that emails do not leave, and why.
  const { id } = (await job()) ?? {}
  expect(log.error).toHaveBeenCalledWith(
    { job: id, code: 'ESOCKET' },
    'An email could not be sent. It is tried again later',
  )

  await work.stop()
  work = await startBackgroundWork({ config, outbox, log, queueOptions: FAST })
  await expect.poll(() => mailbox.count(to), { timeout: 30_000 }).toBe(1)
})

test('an email that is given up is reported as such, once', { timeout: 45_000 }, async () => {
  await restartWith(configWith({ SMTP_URL: 'smtp://127.0.0.1:9' }))
  // The next start of the queue restores the limit.
  await superDb.execute(sql`update pgboss.queue set retry_limit = 1`)
  await queueTo(`lost@${domain}`)
  await outbox.dispatch()
  await expect.poll(async () => (await job())?.state, { timeout: 30_000 }).toBe('failed')

  const { id } = (await job()) ?? {}
  const about = log.error.mock.calls.filter(([fields]) => fields.job === id)
  expect(about).toEqual([
    [{ job: id, code: 'ESOCKET' }, 'An email could not be sent. It is tried again later'],
    [{ job: id, code: 'ESOCKET' }, 'An email could not be sent and is given up. It is not tried again'],
  ])

  await work.stop()
  work = await startBackgroundWork({ config, outbox, log, queueOptions: FAST })
})

/** Starts a mail server that gives `answer` to each recipient, `delayMs` after it was asked. */
async function startMailServer(answer: string, delayMs = 0): Promise<{ config: Config; asked: () => number }> {
  let asked = 0
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.write('220 mail.example ready\r\n')
    socket.on('data', (data) => {
      const text = data.toString()
      if (text.startsWith('RCPT')) {
        asked++
        setTimeout(() => socket.write(`${answer}\r\n`), delayMs)
      } else if (text.startsWith('DATA')) socket.write('354 Go on\r\n')
      else socket.write('250 OK\r\n')
    })
  })
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const smtpUrl = `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { config: configWith({ SMTP_URL: smtpUrl }), asked: () => asked }
}

async function restartWith(changed: Config, queueOptions: QueueOptions = FAST): Promise<void> {
  await work.stop()
  work = await startBackgroundWork({ config: changed, outbox, log, queueOptions })
}

test('an address refused for good is given up at once, and named nowhere', async () => {
  const to = `refused@${domain}`
  const server = await startMailServer(`550 No mailbox ${to}`)
  await restartWith(server.config)
  await queueTo(to)
  await outbox.dispatch()
  await expect.poll(async () => (await job())?.state).toBe('failed')
  expect(server.asked()).toBe(1)

  const { id, retry_count } = (await job()) ?? {}
  expect(retry_count).toBe(0)
  expect(log.error.mock.calls).toEqual([
    [{ job: id, code: 'EENVELOPE' }, 'The mail server refuses the address of an email, which is given up'],
  ])
  const stored = JSON.stringify(await rawRows(superDb, 'pgboss.job'))
  expect(stored).toContain('EENVELOPE')
  expect(stored).not.toContain('refused@')
  expect(JSON.stringify(log.error.mock.calls)).not.toContain('refused@')
  await restartWith(config)
})

test('an address refused for now is tried again', async () => {
  const to = `later@${domain}`
  const server = await startMailServer(`450 Try ${to} later`)
  await restartWith(server.config)
  await queueTo(to)
  await outbox.dispatch()
  await expect.poll(async () => (await job())?.retry_count).toBeGreaterThanOrEqual(1)
  expect(JSON.stringify(await rawRows(superDb, 'pgboss.job'))).not.toContain('later@')
  await restartWith(config)
})

test('stopping waits for a sending in progress', async () => {
  const server = await startMailServer('250 OK', 700)
  await restartWith(server.config)
  await queueTo(`slow@${domain}`)
  await outbox.dispatch()
  await expect.poll(() => server.asked()).toBe(1)
  // Two calls at once wait for the same end.
  await Promise.all([work.stop(), work.stop()])
  expect(await job()).toMatchObject({ state: 'completed' })
  expect(log.error).not.toHaveBeenCalled()
  await restartWith(config)
})

test('stopping says which sending it did not wait for', async () => {
  const server = await startMailServer('250 OK', 60_000)
  await restartWith(server.config, { ...FAST, expireInSeconds: 30, stopTimeoutSeconds: 1 })
  await queueTo(`stuck@${domain}`)
  await outbox.dispatch()
  await expect.poll(() => server.asked()).toBe(1)
  await work.stop()
  const { id, state } = (await job()) ?? {}
  expect(state).toBe('retry')
  expect(log.error.mock.calls).toEqual([
    [{ jobs: [id] }, 'The job queue stopped before these jobs had ended, which counts as a failed attempt'],
  ])
  await restartWith(config)
})

test('without its database the queue is tried again, and stops when asked', async () => {
  const down = configWith({ JOBS_DATABASE_URL: 'postgres://reimbear_jobs:x@127.0.0.1:9/none' })
  const waiting = await startBackgroundWork({ config: down, outbox: createOutbox(authDb, key, log), log })
  const failures = () =>
    log.error.mock.calls.filter(([, text]) => text === 'The job queue could not start. It is tried again')
  expect(failures()).toEqual([[{ code: 'ECONNREFUSED' }, expect.any(String)]])
  await expect.poll(() => failures().length).toBe(2)
  await waiting.stop()
  await waiting.stop()
})
