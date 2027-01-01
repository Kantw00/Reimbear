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
import { buildProblem } from './support/build.ts'
import { type Installation, type InstallationName, ORIGINS, shareEnvironment } from './support/environment.ts'
import { stoppedLater } from './support/leftovers.ts'
import { startMaps } from './support/maps.ts'
import { startReading } from './support/reading.ts'
import { daysAgo, YEN_PER_EURO } from './support/receipts.ts'

const SUPERUSER = { name: 'postgres', password: 'superuser-password' }
const OWNER = { name: 'reimbear_owner', password: 'owner-password' }
const AUTH: RoleLogin = { name: 'reimbear_auth', password: 'auth-password' }
const APP: RoleLogin = { name: 'reimbear_app', password: 'app-password' }
const JOBS: RoleLogin = { name: 'reimbear_jobs', password: 'jobs-password' }

/**
 * Starts PostgreSQL, a mail server, Keycloak and what stands in for the providers that read receipts and measure ways, prepares a
 * database for each installation, and says where everything is. Playwright starts the servers afterwards, and the
 * global teardown stops all of it.
 */
export default async function setup(): Promise<void> {
  stopWhenTold()
  const problem = await buildProblem()
  if (problem !== null) throw new Error(problem)

  useLocalDockerSocket()
  const { filesDir } = await stoppedLater(makeFilesDir())
  const [database, mail, keycloak, reading, maps] = await Promise.all([
    stoppedLater(startPostgres()),
    stoppedLater(startMailpit()),
    stoppedLater(startKeycloak(ORIGINS.foundation)),
    stoppedLater(startReading()),
    stoppedLater(startMaps()),
  ])

  const install = async (name: InstallationName): Promise<Installation> => {
    const urlOf = ({ name: role, password }: { name: string; password: string }) =>
      `postgres://${role}:${password}@${database.getHost()}:${database.getPort()}/${name}`
    await createDatabase(urlOf(SUPERUSER), name)
    await migrate(urlOf(OWNER), [AUTH, APP, JOBS])
    return {
      server: {
        PUBLIC_URL: ORIGINS[name],
        PORT: new URL(ORIGINS[name]).port,
        DATABASE_URL: urlOf(APP),
        AUTH_DATABASE_URL: urlOf(AUTH),
        JOBS_DATABASE_URL: urlOf(JOBS),
        SECRET_KEY: randomBytes(32).toString('base64'),
        SETUP_TOKEN: 'the setup token of the browser tests',
        SMTP_URL: mail.smtpUrl,
        MAIL_FROM: 'Reimbear <expenses@reimbear.example>',
        SSO_PRIVATE_ORIGINS: keycloak.origin,
        // Where somebody also has a company of their own.
        SIGNUPS: name === 'foundation' ? 'closed' : 'open',
        FILES_DIR: join(filesDir, name),
        // They come from the internet, which no test reaches. The setup stores the one that is needed.
        RATES: 'off',
        WEB_ROOT: join(import.meta.dirname, '..', 'apps', 'web', 'dist'),
        LOG_LEVEL: 'error',
      },
      superuserUrl: urlOf(SUPERUSER),
      readingUrl: reading.url,
      mapsUrl: maps.url,
    }
  }

  await createOwner(`postgres://${SUPERUSER.name}:${SUPERUSER.password}@${database.getHost()}:${database.getPort()}`)
  // One after the other: the roles belong to both.
  const installations = {
    foundation: await install('foundation'),
    expenses: await install('expenses'),
    anywhere: await install('anywhere'),
  }
  await storeYenRate(installations.expenses.superuserUrl)

  const { stop: _stop, ...provider } = keycloak
  await createKeycloakUser(provider, {
    email: 'eve@acme.test',
    firstName: 'Eve',
    lastName: 'Admin',
    password: provider.user.password,
  })
  shareEnvironment({ installations, mailApiUrl: mail.apiUrl, keycloak: provider })
}

async function makeFilesDir() {
  const filesDir = await mkdtemp(join(tmpdir(), 'reimbear-e2e-'))
  return { filesDir, stop: () => rm(filesDir, { recursive: true, force: true }) }
}

/**
 * Playwright stops its servers and calls the global teardown when it is interrupted from the keyboard, and ends at once
 * with any other signal. Whoever stops a run from outside sends SIGTERM, which is the same wish.
 */
function stopWhenTold(): void {
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => process.kill(process.pid, 'SIGINT'))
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

/** Runs statements as the superuser, one after the other. */
async function run(url: string, statements: readonly string[]): Promise<void> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    for (const statement of statements) await client.query(statement)
  } finally {
    await client.end()
  }
}

/** Creates the owner of the databases, with the attributes that it has in an installation. */
const createOwner = (server: string) =>
  run(`${server}/postgres`, [
    `create role ${OWNER.name} login nosuperuser nobypassrls createrole nocreatedb password '${OWNER.password}'`,
  ])

function createDatabase(superuserUrl: string, name: string): Promise<void> {
  const url = new URL(superuserUrl)
  url.pathname = '/postgres'
  return run(url.href, [`create database ${name} owner ${OWNER.name}`])
}

/** Stores what the European Central Bank would have published three days ago. The product looks back a week. */
const storeYenRate = (superuserUrl: string) =>
  run(superuserUrl, [
    `insert into ref.exchange_rate (source, day, currency, per_euro)
       values ('ecb', '${daysAgo(3)}', 'JPY', ${YEN_PER_EURO})`,
  ])
