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
 * Starts one PostgreSQL server for the whole test run and migrates one database in it. Roles belong to the whole
 * server, so the migrations run here, once, and each test file then copies the result, which takes milliseconds.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  useLocalDockerSocket()
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('postgres')
    .withUsername(OWNER.name)
    .withPassword(OWNER.password)
    // PostgreSQL 18 keeps its data under /var/lib/postgresql/18. It is thrown away with the container.
    .withTmpFs({ '/var/lib/postgresql': 'rw' })
    .withCommand(SERVER_COMMAND)
    .start()
  try {
    const address = `${container.getHost()}:${container.getPort()}`
    const url = (database: string) => `postgres://${OWNER.name}:${OWNER.password}@${address}/${database}`
    const client = new pg.Client({ connectionString: url('postgres') })
    await client.connect()
    try {
      await client.query(`create database ${TEMPLATE}`)
    } finally {
      await client.end()
    }
    await migrate(url(TEMPLATE), ROLES)
    project.provide('postgres', { address, owner: OWNER, template: TEMPLATE, roles: ROLES })
  } catch (error) {
    await container.stop()
    throw error
  }
  return async () => {
    await container.stop()
  }
}
