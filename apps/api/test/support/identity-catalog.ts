import { sql } from 'drizzle-orm'
import type { Db } from '../../src/db/client.ts'

// What the catalog of PostgreSQL says about tables of any schema, for tests that compare it with what is intended.
// Tables are written `schema.table`, and a table that does not exist makes the query fail.

/** The comparison with the company of the transaction, as PostgreSQL prints it back. */
const COMPANY_POLICY = "(company_id = (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid)"

const TABLE_PRIVILEGES = ['DELETE', 'INSERT', 'MAINTAIN', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE']
/** Those that can also be given on some columns only. */
const COLUMN_PRIVILEGES = ['INSERT', 'REFERENCES', 'SELECT', 'UPDATE']

/** The tables as rows of `t (name, oid)`. */
function tableList(tables: readonly string[]) {
  const names = sql.join(
    tables.map((table) => sql`${table}`),
    sql`, `,
  )
  return sql`(select name, name::regclass::oid as oid from unnest(array[${names}]::text[]) as name) as t`
}

/**
 * Every column of the tables of a schema, as `<table>.<column> <type>`, followed by `not null` when it is, sorted. The
 * types are written as PostgreSQL writes them.
 */
export async function columnsIn(superDb: Db, schema: string): Promise<string[]> {
  const columns = await superDb.execute<{ line: string }>(sql`
    select c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
      || case when a.attnotnull then ' not null' else '' end as line
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = ${schema}::regnamespace and c.relkind in ('r', 'p')`)
  return columns.rows.map((column) => column.line).sort()
}

/** Every policy on the tables, as `<table>: <policy> <command> to <roles>`, sorted. */
export async function policiesOn(superDb: Db, tables: readonly string[]): Promise<string[]> {
  const policies = await superDb.execute<{ line: string }>(sql`
    select t.name || ': ' || p.policyname || ' ' || p.cmd || ' to ' || array_to_string(p.roles, ', ') as line
    from ${tableList(tables)}
    join pg_class c on c.oid = t.oid
    join pg_policies p on p.schemaname = c.relnamespace::regnamespace::text and p.tablename = c.relname`)
  return policies.rows.map((policy) => policy.line).sort()
}

/**
 * What a role may do on each table, as `<table>: <privileges>`, sorted. A privilege held on some columns only is
 * followed by their names. A table on which the role holds nothing is left out.
 */
export async function rightsOf(superDb: Db, role: string, tables: readonly string[]): Promise<string[]> {
  const onTables = await superDb.execute<{ name: string; privilege: string }>(sql`
    select t.name, privilege
    from ${tableList(tables)}
    cross join unnest(string_to_array(${TABLE_PRIVILEGES.join()}, ',')) as privilege
    where has_table_privilege(${role}, t.oid, privilege)`)
  const onColumns = await superDb.execute<{ name: string; privilege: string; columns: string }>(sql`
    select t.name, privilege, string_agg(a.attname, ', ' order by a.attname) as columns
    from ${tableList(tables)}
    join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
    cross join unnest(string_to_array(${COLUMN_PRIVILEGES.join()}, ',')) as privilege
    where not has_table_privilege(${role}, t.oid, privilege)
      and has_column_privilege(${role}, t.oid, a.attnum, privilege)
    group by t.name, privilege`)
  return tables
    .flatMap((table) => {
      const rights = [
        ...onTables.rows.filter((right) => right.name === table).map((right) => right.privilege),
        ...onColumns.rows
          .filter((right) => right.name === table)
          .map((right) => `${right.privilege} (${right.columns})`),
      ]
      return rights.length > 0 ? [`${table}: ${rights.sort().join(', ')}`] : []
    })
    .sort()
}

/**
 * Names the tables that do not confine `reimbear_auth` to the company of its transaction. A confined table has a
 * `company_id` that cannot be null, row-level security enabled and forced, and the policy `company_rows`: for all
 * commands, for `reimbear_auth` alone, comparing `company_id` with that company both for the rows that are read and
 * for the rows that are written. `policiesOn` shows which other policies there are.
 */
export async function tablesNotForcedByCompany(superDb: Db, tables: readonly string[]): Promise<string[]> {
  const unprotected = await superDb.execute<{ name: string }>(sql`
    select t.name
    from ${tableList(tables)}
    join pg_class c on c.oid = t.oid
    where not (
      c.relrowsecurity
      and c.relforcerowsecurity
      and exists (
        select from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'company_id' and a.attnotnull and not a.attisdropped
      )
      and exists (
        select from pg_policy p
        where p.polrelid = c.oid
          and p.polname = 'company_rows'
          and p.polpermissive
          and p.polcmd = '*'
          and p.polroles = array['reimbear_auth'::regrole::oid]
          and pg_get_expr(p.polqual, p.polrelid) = ${COMPANY_POLICY}
          and pg_get_expr(p.polwithcheck, p.polrelid) = ${COMPANY_POLICY}
      )
    )`)
  return unprotected.rows.map((table) => table.name).sort()
}
