import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import pg from 'pg'
import { inject } from 'vitest'
import type { Db } from '../../src/db/client.ts'
import type { RoleLogin, RoleName } from '../../src/db/migrate.ts'

export type TestDatabase = {
  /** Connects as the owner, a superuser: row-level security does not apply to it. */
  ownerUrl: string
  appUrl: string
  authUrl: string
  jobsUrl: string
  /** The roles as the server has them. `migrate` must be given these, or it changes passwords for every test file. */
  roles: readonly RoleLogin[]
  /** Removes the database. Close the connections to it first. */
  drop(): Promise<void>
}

/**
 * Creates a database for one test file, migrated and without any row, in the server that the global setup started.
 * With `empty`, the database has not been migrated at all.
 */
export async function createTestDatabase(options: { empty?: boolean } = {}): Promise<TestDatabase> {
  const { address, owner, template, roles } = inject('postgres')
  const name = `test_${randomUUID().replaceAll('-', '')}`
  const url = (user: string, password: string, database: string) =>
    `postgres://${user}:${password}@${address}/${database}`
  const roleUrl = (roleName: RoleName) => {
    const role = roles.find((candidate) => candidate.name === roleName)
    if (!role) throw new Error(`The test server has no role ${roleName}`)
    return url(role.name, role.password, name)
  }
  const asOwner = async (statement: string) => {
    const client = new pg.Client({ connectionString: url(owner.name, owner.password, 'postgres') })
    await client.connect()
    try {
      await client.query(statement)
    } finally {
      await client.end()
    }
  }

  if (options.empty) {
    await asOwner(`create database ${name}`)
  } else {
    await copyTemplate(asOwner, name, template)
    // A copy keeps the schemas, tables, grants and policies of its template, but not the privileges on the
    // database itself, which the first migration set.
    await asOwner(`revoke all on database ${name} from public;
      grant connect on database ${name} to reimbear_auth, reimbear_app, reimbear_jobs`)
  }
  return {
    ownerUrl: url(owner.name, owner.password, name),
    appUrl: roleUrl('reimbear_app'),
    authUrl: roleUrl('reimbear_auth'),
    jobsUrl: roleUrl('reimbear_jobs'),
    roles,
    drop: () => asOwner(`drop database ${name} with (force)`),
  }
}

/** A session still closing on the template makes PostgreSQL refuse the copy with this code. */
const TEMPLATE_IN_USE = '55006'

async function copyTemplate(asOwner: (statement: string) => Promise<void>, name: string, template: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await asOwner(`create database ${name} template ${template}`)
      return
    } catch (error) {
      if (attempt === 10 || !(error instanceof pg.DatabaseError) || error.code !== TEMPLATE_IN_USE) throw error
      await sleep(100)
    }
  }
}

/** The policy that every business table must have, as PostgreSQL prints it back. */
const COMPANY_POLICY = "(company_id = (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid)"

/** What `reimbear_app` may hold on a table or a view: these four, and no right to pass them on. */
const PRIVILEGES_BEYOND_ROWS = [
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
  'MAINTAIN',
  ...['SELECT', 'INSERT', 'UPDATE', 'DELETE'].map((privilege) => `${privilege} WITH GRANT OPTION`),
].join(', ')

/**
 * Names everything in the schema `app` through which `reimbear_app` could reach the rows of a company other than
 * the one of its transaction. An empty answer is what every migration must leave behind.
 *
 * - A table that is not protected like the others. A protected table has a `company_id` that cannot be null,
 *   row-level security enabled and forced, and exactly one policy: for all commands, for `reimbear_app` alone,
 *   comparing `company_id` with the company of the transaction both for the rows that are read and for the rows
 *   that are written.
 * - A view that reads with the rights of its owner, which is every view not created `WITH (security_invoker =
 *   true)`: the owner is not subject to the policies.
 * - A materialized view or a foreign table, neither of which can have row-level security.
 * - A table or a view on which `reimbear_app` holds more than SELECT, INSERT, UPDATE and DELETE. TRUNCATE, for
 *   one, empties a table without consulting any policy.
 * - A function that runs with the rights of its owner (SECURITY DEFINER) and that `reimbear_app` may call, which
 *   is the case of every new function until EXECUTE is revoked from PUBLIC. It is named with its arguments.
 */
export async function tablesWithoutForcedRls(ownerDb: Db): Promise<string[]> {
  const result = await ownerDb.execute<{ name: string }>(sql`
    select c.relname as name
    from pg_class c
    where c.relnamespace = 'app'::regnamespace
      and c.relkind in ('r', 'p')
      and not (
        c.relrowsecurity
        and c.relforcerowsecurity
        and exists (
          select from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'company_id' and a.attnotnull and not a.attisdropped
        )
        and (select count(*) from pg_policy p where p.polrelid = c.oid) = 1
        and exists (
          select from pg_policy p
          where p.polrelid = c.oid
            and p.polpermissive
            and p.polcmd = '*'
            and p.polroles = array['reimbear_app'::regrole::oid]
            and pg_get_expr(p.polqual, p.polrelid) = ${COMPANY_POLICY}
            and pg_get_expr(p.polwithcheck, p.polrelid) = ${COMPANY_POLICY}
        )
      )
    union
    select c.relname
    from pg_class c
    where c.relnamespace = 'app'::regnamespace
      and (
        c.relkind in ('m', 'f')
        or (
          c.relkind = 'v'
          and not coalesce(c.reloptions, '{}') && array['security_invoker=true', 'security_invoker=on']
        )
      )
    union
    select c.relname
    from pg_class c
    where c.relnamespace = 'app'::regnamespace
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and (
        has_table_privilege('reimbear_app', c.oid, ${PRIVILEGES_BEYOND_ROWS})
        or has_any_column_privilege('reimbear_app', c.oid, 'REFERENCES')
      )
    union
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
    from pg_proc p
    where p.pronamespace = 'app'::regnamespace
      and p.prosecdef
      and has_function_privilege('reimbear_app', p.oid, 'EXECUTE')
    order by name`)
  return result.rows.map((row) => row.name)
}
