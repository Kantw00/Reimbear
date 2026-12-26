import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import pg from 'pg'
import { describe, expect, test, vi } from 'vitest'
import { migrate, type RoleLogin } from '../src/db/migrate.ts'
import { useLocalDockerSocket } from './support/docker.ts'
import { POSTGRES_IMAGE } from './support/images.ts'
import { createTestDatabase } from './support/postgres.ts'
import { migration } from './valid-env.ts'

/** How long a migration may take to connect. */
const CONNECTION_LIMIT_MS = 10_000

/** Starts a server on this machine that speaks no PostgreSQL, and gives a URL of the owner that leads to it. */
async function listen(onConnection: (socket: Socket) => void) {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    onConnection(socket)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    ownerUrl: `postgres://reimbear_owner:x@127.0.0.1:${(server.address() as AddressInfo).port}/reimbear`,
    async stop() {
      const closed = once(server, 'close')
      server.close()
      for (const socket of sockets) socket.destroy()
      await closed
    },
  }
}

/** Runs the built entry point without blocking this process, which plays the server that it connects to. */
async function runEntryPoint(ownerUrl: string) {
  const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'dist', 'migrate-main.js')], {
    env: { ...migration, OWNER_DATABASE_URL: ownerUrl },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Stops a run that has no limit of its own.
    timeout: 2 * CONNECTION_LIMIT_MS,
  })
  const [stdout, stderr, [status]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'exit')])
  return { status, stdout, stderr }
}

// These two wait for the limit to pass, so they do it together.
describe.concurrent('the time a migration waits', { timeout: 40_000 }, () => {
  test('ends after ten seconds when the address accepts the connection and never answers', async ({ expect }) => {
    const silent = await listen(() => {})
    try {
      const start = performance.now()
      const outcome = await runEntryPoint(silent.ownerUrl)
      expect(outcome).toEqual({ status: 1, stdout: '', stderr: 'Database error without a code\n' })
      expect(performance.now() - start).toBeGreaterThan(CONNECTION_LIMIT_MS - 100)
    } finally {
      await silent.stop()
    }
  })

  test('has no end when another migration holds the lock', async ({ expect }) => {
    const { ownerUrl, roles, drop } = await createTestDatabase({ empty: true })
    const blocker = new pg.Client({ connectionString: ownerUrl })
    await blocker.connect()
    let released = false
    try {
      // An open transaction that created the first schema holds the first migration where it creates its own.
      await blocker.query('begin; create schema auth')
      const runs = Promise.all(
        [1, 2].map(async () => {
          await migrate(ownerUrl, roles)
          return released
        }),
      )
      // Seen from the start, so that a run that fails early does not count as an unhandled error.
      runs.catch(() => {})
      const waitingForTheLock = `select from pg_locks where locktype = 'advisory' and not granted
        and database = (select oid from pg_database where datname = current_database())`
      await vi.waitFor(async () => expect((await blocker.query(waitingForTheLock)).rowCount).toBe(1), 10_000)
      await blocker.query('select pg_sleep($1)', [CONNECTION_LIMIT_MS / 1000 + 1])
      released = true
      await blocker.query('rollback')
      expect(await runs).toEqual([true, true])
    } finally {
      await blocker.end()
      await drop()
    }
  })
})

test('a connection that closes without an answer is reported in one line', async () => {
  const closing = await listen((socket) => socket.end())
  try {
    const outcome = await runEntryPoint(closing.ownerUrl)
    expect(outcome).toEqual({ status: 1, stdout: '', stderr: 'Database error without a code\n' })
  } finally {
    await closing.stop()
  }
})

// Roles belong to the whole server, which the other test files share, hence a server of its own.
test('migrate stops at a role that may bypass row-level security', { timeout: 120_000 }, async () => {
  const roles: readonly RoleLogin[] = [
    { name: 'reimbear_auth', password: 'auth-password' },
    { name: 'reimbear_app', password: 'app-password' },
    { name: 'reimbear_jobs', password: 'jobs-password' },
  ]
  useLocalDockerSocket()
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withTmpFs({ '/var/lib/postgresql': 'rw' })
    .withCommand(['postgres', '--fsync=off'])
    .start()
  try {
    const superuser = new pg.Client({ connectionString: container.getConnectionUri() })
    await superuser.connect()
    try {
      await superuser.query("create role reimbear_owner login createrole password 'owner-password'")
      await superuser.query('create database reimbear owner reimbear_owner')
      const address = `${container.getHost()}:${container.getPort()}`
      const ownerUrl = `postgres://reimbear_owner:owner-password@${address}/reimbear`
      // The owner created the three roles, so nothing but the attribute can stop the runs below.
      await migrate(ownerUrl, roles)
      for (const { name } of roles) {
        await superuser.query(`alter role ${name} bypassrls`)
        await expect(migrate(ownerUrl, roles), name).rejects.toMatchObject({ code: '42501' })
        await superuser.query(`alter role ${name} nobypassrls`)
      }
      await migrate(ownerUrl, roles)
    } finally {
      await superuser.end()
    }
  } finally {
    await container.stop()
  }
})
