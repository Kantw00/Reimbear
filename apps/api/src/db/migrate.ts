import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'

export type RoleName = 'reimbear_auth' | 'reimbear_app' | 'reimbear_jobs'
export type RoleLogin = { name: RoleName; password: string }

const ROLE_NAMES: readonly RoleName[] = ['reimbear_auth', 'reimbear_app', 'reimbear_jobs']

/** What every role is. None may bypass row-level security. */
const ROLE_ATTRIBUTES = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT'

/** Stated again at every run, whatever the role was before. */
const ATTRIBUTES_ALWAYS_RESET = 'LOGIN'

/**
 * Attributes that no role may have, by their column in `pg_roles`, and what takes each away. An owner that is not
 * a superuser may not name some of them at all, not even to take them away: SUPERUSER, and CREATEDB, REPLICATION or
 * BYPASSRLS unless it has them itself. Each is therefore named only where a role has it. An owner that cannot take
 * it away is then refused and the run fails, which is right for a role that became able to read every company.
 */
const ATTRIBUTES_RESET_IF_SET = {
  rolsuper: 'NOSUPERUSER',
  rolcreatedb: 'NOCREATEDB',
  rolcreaterole: 'NOCREATEROLE',
  rolreplication: 'NOREPLICATION',
  rolbypassrls: 'NOBYPASSRLS',
  rolinherit: 'NOINHERIT',
} as const

/** The role that owns a schema. The owner of the database must be allowed to act as it to hand the schema over. */
const SCHEMA_OWNING_ROLE: RoleName = 'reimbear_jobs'

/** The roles that serve requests. A request that stops answering must not keep its connection and its locks. */
const REQUEST_ROLES: readonly RoleName[] = ['reimbear_auth', 'reimbear_app']
const REQUEST_ROLE_SETTING = "idle_in_transaction_session_timeout = '30s'"

/**
 * Printable ASCII without the space. PostgreSQL and the driver do not prepare other characters in the same way before
 * they hash a password, so a role could be given one that never opens a connection.
 */
export const ROLE_PASSWORD_FORMAT = /^[\x21-\x7e]+$/

/** The SQL files are next to this module, in the sources and in the build. */
const MIGRATIONS = new URL('./migrations/', import.meta.url)

/** Says which file could not be applied. The cause is the error of the database. */
export class MigrationError extends Error {
  readonly file: string

  constructor(file: string, cause: unknown) {
    super(`The migration ${file} failed`, { cause })
    this.file = file
  }
}

/** Any number that nothing else in the database uses as an advisory lock. */
const LOCK_KEY = 7_233_901_554

/** For connecting only. Waiting for the lock has no limit: the migration that holds it may take long. */
const CONNECTION_TIMEOUT_MS = 10_000

/**
 * Brings the database to the current version: creates or updates the three roles, then applies the SQL files that
 * are not yet recorded in `public.schema_migration`, in the order of their names, each in its own transaction.
 * With `rolesOnly`, stops once the roles are ready and creates nothing in the database: a backup is loaded into an
 * empty database, and names the roles.
 *
 * Safe to call before every start, and several times at once: a lock lets one caller work while the others wait
 * and then find nothing left to do. Calling it again is also how a changed password reaches the database.
 *
 * `ownerUrl` must connect as a role that owns the database and has CREATEROLE, because it creates the three roles.
 * It needs neither SUPERUSER nor BYPASSRLS, and should have neither. It then reads no row of a table whose row-level
 * security is forced, although it owns the table: a migration changes the structure and never the rows. If the
 * three roles exist already, the owner also needs the ADMIN option on each of them, which it has for the roles it
 * created. It becomes a member of `reimbear_jobs`, with the right to act as that role and without inheriting from
 * it: PostgreSQL asks for that right before a schema can be given to the role.
 */
export async function migrate(
  ownerUrl: string,
  roles: readonly RoleLogin[],
  options: { rolesOnly?: boolean } = {},
): Promise<void> {
  for (const role of roles) {
    if (!ROLE_NAMES.includes(role.name)) throw new Error('Unknown database role')
    if (!ROLE_PASSWORD_FORMAT.test(role.password)) {
      throw new Error('The password of a database role must be printable ASCII')
    }
  }
  for (const name of ROLE_NAMES) {
    if (!roles.some((role) => role.name === name)) throw new Error(`A password is needed for the role ${name}`)
  }
  const client = new pg.Client({ connectionString: ownerUrl, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS })
  // A connection that breaks between two queries is reported here. The next query fails and says so.
  client.on('error', () => {})
  try {
    await client.connect()
    // The lock belongs to the session, so closing the connection releases it, whatever happened before.
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY])
    for (const role of roles) await ensureRole(client, role)
    if (options.rolesOnly) return
    await limitDatabaseAccess(client)
    await client.query(`create table if not exists public.schema_migration (
      name text primary key,
      applied_at timestamptz not null default now()
    )`)
    const applied = new Set(
      (await client.query('select name from public.schema_migration')).rows.map((row) => row.name),
    )
    const files = (await readdir(MIGRATIONS)).filter((file) => file.endsWith('.sql')).sort()
    for (const file of files) {
      if (!applied.has(file)) await applyFile(client, file)
    }
  } finally {
    await client.end()
  }
}

/**
 * Lets only the three roles connect to the database, and nobody create a temporary table in it. The privileges on a
 * database are not part of its backup, so a restored one has lost them although its first migration is recorded.
 */
async function limitDatabaseAccess(client: pg.Client): Promise<void> {
  await client.query(`DO $$
    BEGIN
      EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
      EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${ROLE_NAMES.join(', ')}', current_database());
    END
    $$`)
}

async function applyFile(client: pg.Client, file: string): Promise<void> {
  const statements = await readFile(new URL(file, MIGRATIONS), 'utf8')
  await client.query('begin')
  try {
    // Without parameters, PostgreSQL accepts a text that holds several statements.
    await client.query(statements)
    await client.query('insert into public.schema_migration (name) values ($1)', [file])
    await client.query('commit')
  } catch (error) {
    // If the connection is lost, closing it undoes the transaction, and the first error is the one to report.
    await client.query('rollback').catch(() => {})
    throw new MigrationError(file, error)
  }
}

/** Errors that PostgreSQL raises when two sessions create or change the same role at the same moment. */
const ROLE_RACE_CODES: ReadonlySet<string | undefined> = new Set(['42710', '23505', 'XX000'])
const ROLE_ATTEMPTS = 8

/**
 * Creates the role, or resets its attributes and password if it exists.
 *
 * Roles belong to the whole server while the migration lock belongs to one database. Two databases of one server,
 * as in the tests, can therefore reach this point together, and PostgreSQL then refuses one of them: the role
 * "already exists", or its row was "concurrently updated". The work is tried again, and succeeds once the other
 * session has finished.
 */
async function ensureRole(client: pg.Client, role: RoleLogin): Promise<void> {
  const name = pg.escapeIdentifier(role.name)
  const password = `PASSWORD ${pg.escapeLiteral(scramVerifier(role.password))}`
  for (let attempt = 1; ; attempt++) {
    try {
      const columns = Object.keys(ATTRIBUTES_RESET_IF_SET).join(', ')
      const existing = (await client.query(`select ${columns} from pg_roles where rolname = $1`, [role.name])).rows[0]
      if (existing) {
        const unwanted = Object.entries(ATTRIBUTES_RESET_IF_SET).flatMap(([column, reset]) =>
          existing[column] ? [reset] : [],
        )
        await client.query(`ALTER ROLE ${name} ${[ATTRIBUTES_ALWAYS_RESET, ...unwanted].join(' ')} ${password}`)
      } else {
        await client.query(`CREATE ROLE ${name} ${ROLE_ATTRIBUTES} ${password}`)
      }
      if (REQUEST_ROLES.includes(role.name)) await client.query(`ALTER ROLE ${name} SET ${REQUEST_ROLE_SETTING}`)
      if (role.name === SCHEMA_OWNING_ROLE) await allowActingAs(client, role.name)
      return
    } catch (error) {
      const code = error instanceof pg.DatabaseError ? error.code : undefined
      if (attempt === ROLE_ATTEMPTS || !ROLE_RACE_CODES.has(code)) throw error
      // Sessions that collided wait for different times, so that they do not collide again.
      await sleep(Math.random() * 100 * attempt)
    }
  }
}

/**
 * Lets the owner act as the role, which PostgreSQL requires before it gives the role a schema. A superuser can
 * already, and so can an owner that went through here before: nothing is granted then.
 */
async function allowActingAs(client: pg.Client, roleName: RoleName): Promise<void> {
  const able = await client.query("select pg_has_role(current_user, $1, 'SET') as able", [roleName])
  if (able.rows[0]?.able) return
  await client.query(`GRANT ${pg.escapeIdentifier(roleName)} TO CURRENT_USER WITH SET TRUE, INHERIT FALSE`)
}

/**
 * Computes what PostgreSQL stores for a password under SCRAM-SHA-256 (RFC 5803). Sending this instead of the
 * password keeps the password itself out of the statement, and so out of the server's logs and activity views.
 */
function scramVerifier(password: string): string {
  const iterations = 4096
  const salt = randomBytes(16)
  const salted = pbkdf2Sync(password.normalize('NFKC'), salt, iterations, 32, 'sha256')
  const clientKey = createHmac('sha256', salted).update('Client Key').digest()
  const storedKey = createHash('sha256').update(clientKey).digest()
  const serverKey = createHmac('sha256', salted).update('Server Key').digest()
  const encoded = [salt, storedKey, serverKey].map((bytes) => bytes.toString('base64'))
  return `SCRAM-SHA-256$${iterations}:${encoded[0]}$${encoded[1]}:${encoded[2]}`
}
