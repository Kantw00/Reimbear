import { Writable } from 'node:stream'
import { sql } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { seedPerson } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { type Call, startTestServer } from './support/server.ts'

const ADDRESS = 'ada@acme.test'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let call: Call
let ada: { id: string }

const chunks: string[] = []
const logLines = () => chunks.join('')
type ErrorRecord = Record<string, unknown> & { cause?: ErrorRecord; errors?: ErrorRecord[] }
const logged = () =>
  logLines()
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { msg: string; err: ErrorRecord })

/** What the route `/probe/write` writes to the log. */
let write: (log: FastifyRequest['log']) => void = () => {}

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  ada = await seedPerson(superDb, { email: ADDRESS })
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(String(chunk))
      done()
    },
  })
  server = await startTestServer(database, {
    env: { LOG_LEVEL: 'error' },
    build: { logStream },
    beforeReady: (app) => {
      app.get('/probe/duplicate', { config: { access: 'public' } }, async () => {
        for (let time = 0; time < 2; time++) await app.deps.authDb.execute(duplicate(ADDRESS))
        return {}
      })
      app.get('/probe/write', { config: { access: 'public' } }, async (request) => {
        write(request.log)
        return {}
      })
    },
  })
  call = server.call
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(() => {
  chunks.length = 0
})

/** Writes a session whose token hash is always the same, with a parameter that no log may hold. */
const duplicate = (parameter: string) => sql`
  insert into auth.session (token_hash, user_id, method, idle_expires_at, absolute_expires_at)
  select '\\x01'::bytea, ${ada.id}::uuid, 'password', now(), now() where ${parameter}::text <> ''`

/** The error of a statement that the database refuses. */
async function refused(run: Promise<unknown>): Promise<Error> {
  try {
    await run
  } catch (error) {
    if (error instanceof Error) return error
  }
  throw new Error('The statement was accepted')
}

test('a database error is logged by its code, never with its message or its parameters', async () => {
  expect((await call('GET', '/probe/duplicate')).statusCode).toBe(500)
  const lines = logLines()
  expect(lines).toContain('"code":"23505"')
  expect(lines).toContain('session_token_hash_key')
  expect(lines).not.toMatch(/Failed query|ada@acme\.test|insert into/)

  const refusal = {
    message: 'Database error 23505',
    code: '23505',
    table: 'session',
    constraint: 'session_token_hash_key',
    stack: expect.stringMatching(/^at .*(\nat .*)*$/),
  }
  expect(logged()).toHaveLength(1)
  expect(logged()[0]?.err).toEqual({
    type: 'DrizzleQueryError',
    ...refusal,
    cause: { type: 'DatabaseError', ...refusal },
  })
})

test('the error of the driver is logged by the same rule, without the value that it names', async () => {
  const error = await refused(superDb.$client.query('select $1::uuid', [ADDRESS]))
  expect(error.message).toContain(ADDRESS)
  write = (log) => log.error({ err: new Error('The probe failed', { cause: error }) }, 'Failed')
  await call('GET', '/probe/write')
  expect(logged()[0]?.err).toMatchObject({
    message: 'The probe failed',
    cause: { type: 'DatabaseError', message: 'Database error 22P02', code: '22P02' },
  })
  expect(logLines()).not.toContain(ADDRESS)
})

test('a line of a parameter that reads like a line of the stack is left out', async () => {
  await superDb.execute(sql`delete from auth.session`)
  await superDb.execute(duplicate('x'))
  const error = await refused(superDb.execute(duplicate(`x\n    at ${ADDRESS}`)))
  expect(error.stack).toContain(`\n    at ${ADDRESS}`)
  const renamed = await refused(superDb.execute(duplicate(`x\n    at ${ADDRESS}`)))
  expect(renamed.stack).toContain(ADDRESS)
  // Its message no longer says where the calls begin.
  renamed.message = 'Renamed'
  write = (log) => {
    log.error({ err: error }, 'Failed')
    log.error({ err: renamed }, 'Failed')
  }
  await call('GET', '/probe/write')
  expect(logged()[0]?.err.stack).toMatch(/^at .*error-log\.test\.ts/m)
  expect(logged()[1]?.err).not.toHaveProperty('stack')
  expect(logLines()).not.toContain(ADDRESS)
})

test('a database error that is logged without a message, or in one, gives its code there too', async () => {
  const error = await refused(superDb.execute(sql`select ${ADDRESS}::uuid`))
  write = (log) => {
    log.error(error)
    log.error({ err: error })
    log.error('Failed with %s', error)
    log.error({ err: error, msg: 'A message of its own' })
  }
  await call('GET', '/probe/write')
  expect(logged().map((line) => line.msg)).toEqual([
    'Database error 22P02',
    'Database error 22P02',
    'Failed with Database error 22P02',
    'A message of its own',
  ])
  expect(logLines()).not.toMatch(/ada@acme\.test|Failed query/)
})

test('a query that never reached the database is logged by the code of the connection', async () => {
  const unreachable = createDb('postgres://reimbear_auth:x@127.0.0.1:9/none')
  const error = await refused(unreachable.execute(sql`select ${ADDRESS}::text`))
  await unreachable.$client.end()
  write = (log) => {
    log.error({ err: error }, 'Failed')
    // A cause without a code, which the rule holds for as well.
    log.error({ err: Object.assign(new Error(ADDRESS, { cause: ADDRESS }), { query: '', params: [] }) }, 'Failed')
  }
  await call('GET', '/probe/write')
  expect(logged()[0]?.err).toMatchObject({ message: 'Database error ECONNREFUSED', code: 'ECONNREFUSED' })
  expect(logged()[1]?.err).toMatchObject({
    message: 'Database error',
    cause: { type: 'string', message: 'Database error' },
  })
  expect(logLines()).not.toContain(ADDRESS)
})

test('the errors of an error that gathers several are kept, each by its own rule', async () => {
  const refusal = await refused(superDb.$client.query('select $1::uuid', [ADDRESS]))
  expect(refusal).toBeInstanceOf(pg.DatabaseError)
  write = (log) =>
    log.error({ err: new AggregateError([new Error('No answer'), refusal], 'Every address failed') }, 'Failed')
  await call('GET', '/probe/write')
  expect(logged()[0]?.err).toMatchObject({
    type: 'AggregateError',
    message: 'Every address failed',
    errors: [
      { type: 'Error', message: 'No answer' },
      { type: 'DatabaseError', message: 'Database error 22P02', code: '22P02' },
    ],
  })
  expect(logLines()).not.toContain(ADDRESS)
})
