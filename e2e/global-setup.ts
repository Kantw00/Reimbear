import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import pg from 'pg'
import { migrate, type RoleLogin } from '../apps/api/src/db/migrate.ts'
import { useLocalDockerSocket } from '../apps/api/test/support/docker.ts'
import { POSTGRES_IMAGE } from '../apps/api/test/support/images.ts'
import { createKeycloakUser, startKeycloak } from '../apps/api/test/support/keycloak.ts'
import { startMailpit } from '../apps/api/test/support/mailpit.ts'
import { ORIGIN, PORT, shareEnvironment } from './support/environment.ts'

const DATABASE = 'reimbear'
const SUPERUSER = { name: 'postgres', password: 'superuser-password' }
const OWNER = { name: 'reimbear_owner', password: 'owner-password' }
const AUTH: RoleLogin = { name: 'reimbear_auth', password: 'auth-password' }
const APP: RoleLogin = { name: 'reimbear_app', password: 'app-password' }
const JOBS: RoleLogin = { name: 'reimbear_jobs', password: 'jobs-password' }

/**
 * Starts PostgreSQL, a mail server and Keycloak, prepares the database as an installation does, and says where
 * everything is. Playwright starts the server afterwards. Returns what stops it all.
 */
export default async function setup(): Promise<() => Promise<void>> {
  useLocalDockerSocket()
  const cleanups: (() => Promise<unknown>)[] = []
  const cleanUp = async () => {
    await Promise.all(cleanups.map((clean) => clean()))
  }
  const started = async <Service extends { stop(): Promise<unknown> }>(starting: Promise<Service>) => {
    const service = await starting
    cleanups.push(() => service.stop())
    return service
  }

  try {
    const [database, mail, keycloak] = await Promise.all([
      started(startPostgres()),
      started(startMailpit()),
      started(startKeycloak(ORIGIN)),
    ])
    const filesDir = await mkdtemp(join(tmpdir(), 'reimbear-e2e-'))
    cleanups.push(() => rm(filesDir, { recursive: true, force: true }))

    const urlOf = ({ name, password }: { name: string; password: string }) =>
      `postgres://${name}:${password}@${database.getHost()}:${database.getPort()}/${DATABASE}`
    await createOwner(urlOf(SUPERUSER))
    await migrate(urlOf(OWNER), [AUTH, APP, JOBS])

    const { stop: _stop, ...provider } = keycloak
    await createKeycloakUser(provider, {
      email: 'eve@acme.test',
      firstName: 'Eve',
      lastName: 'Admin',
      password: provider.user.password,
    })

    shareEnvironment({
      server: {
        PUBLIC_URL: ORIGIN,
        PORT: String(PORT),
        DATABASE_URL: urlOf(APP),
        AUTH_DATABASE_URL: urlOf(AUTH),
        JOBS_DATABASE_URL: urlOf(JOBS),
        SECRET_KEY: randomBytes(32).toString('base64'),
        SETUP_TOKEN: 'the setup token of the browser tests',
        SMTP_URL: mail.smtpUrl,
        MAIL_FROM: 'Reimbear <expenses@reimbear.example>',
        SSO_PRIVATE_ORIGINS: keycloak.origin,
        FILES_DIR: filesDir,
        // Its rates come from the internet, which no test reaches.
        RATES: 'off',
        WEB_ROOT: join(import.meta.dirname, '..', 'apps', 'web', 'dist'),
        LOG_LEVEL: 'error',
      },
      superuserUrl: urlOf(SUPERUSER),
      mailApiUrl: mail.apiUrl,
      keycloak: provider,
    })
  } catch (error) {
    await cleanUp()
    throw error
  }
  return cleanUp
}

function startPostgres() {
  return (
    new PostgreSqlContainer(POSTGRES_IMAGE)
      .withDatabase('postgres')
      .withUsername(SUPERUSER.name)
      .withPassword(SUPERUSER.password)
      // PostgreSQL 18 keeps its data under /var/lib/postgresql/18. It is thrown away with the container.
      .withTmpFs({ '/var/lib/postgresql': 'rw' })
      .start()
  )
}

/** Creates the owner of the database, with the attributes that it has in an installation, and its database. */
async function createOwner(superuserUrl: string): Promise<void> {
  const url = new URL(superuserUrl)
  url.pathname = '/postgres'
  const client = new pg.Client({ connectionString: url.href })
  await client.connect()
  try {
    await client.query(
      `create role ${OWNER.name} login nosuperuser nobypassrls createrole nocreatedb password '${OWNER.password}'`,
    )
    await client.query(`create database ${DATABASE} owner ${OWNER.name}`)
  } finally {
    await client.end()
  }
}
