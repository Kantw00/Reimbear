import { PostgreSqlContainer } from '@testcontainers/postgresql'
import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { migrate, type RoleLogin } from '../src/db/migrate.ts'
import { useLocalDockerSocket } from './support/docker.ts'
import { POSTGRES_IMAGE } from './support/images.ts'

/** What a test file needs to make its own database. See `createTestDatabase`. */
export type TestPostgres = {
  /** The server's address, as `host:port`. */
  address: string
  /** Row-level security does not apply to it. For fixtures, never for the product. */
  superuser: { name: string; password: string }
  /** Owns every database, and is what the product migrates with. */
  owner: { name: string; password: string }
  /** The migrated database that each test database is a copy of. Nothing may connect to it. */
  template: string
  roles: readonly RoleLogin[]
}

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: TestPostgres
  }
}

const SUPERUSER = { name: 'postgres', password: 'superuser-password' }
const OWNER = { name: 'reimbear_owner', password: 'owner-password' }
const TEMPLATE = 'reimbear_template'
const ROLES: readonly RoleLogin[] = [
  { name: 'reimbear_auth', password: 'auth-password' },
  { name: 'reimbear_app', password: 'app-password' },
  { name: 'reimbear_jobs', password: 'jobs-password' },
]

// Data that is thrown away needs no flushing to disk. Every test file opens several pools, hence the higher limit.
const SERVER_COMMAND = [
  'postgres',
  '--fsync=off',
  '--synchronous_commit=off',
  '--full_page_writes=off',
  '--max_connections=200',
]

/**
 * Starts one PostgreSQL server for the whole test run and migrates one database in it, as an owner with the same
 * attributes as in an installation. Roles belong to the whole server, so the migrations run here, once, and each
 * test file then copies the result, which takes milliseconds.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  useLocalDockerSocket()
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('postgres')
    .withUsername(SUPERUSER.name)
    .withPassword(SUPERUSER.password)
    // PostgreSQL 18 keeps its data under /var/lib/postgresql/18. It is thrown away with the container.
    .withTmpFs({ '/var/lib/postgresql': 'rw' })
    .withCommand(SERVER_COMMAND)
    .start()
  try {
    const address = `${container.getHost()}:${container.getPort()}`
    const url = (user: { name: string; password: string }, database: string) =>
      `postgres://${user.name}:${user.password}@${address}/${database}`
    const client = new pg.Client({ connectionString: url(SUPERUSER, 'postgres') })
    await client.connect()
    try {
      await client.query(
        `create role ${OWNER.name} login nosuperuser nobypassrls createrole nocreatedb password '${OWNER.password}'`,
      )
      await client.query(`create database ${TEMPLATE} owner ${OWNER.name}`)
    } finally {
      await client.end()
    }
    await migrate(url(OWNER, TEMPLATE), ROLES)
    project.provide('postgres', { address, superuser: SUPERUSER, owner: OWNER, template: TEMPLATE, roles: ROLES })
  } catch (error) {
    await container.stop()
    throw error
  }
  return async () => {
    await container.stop()
  }
}
