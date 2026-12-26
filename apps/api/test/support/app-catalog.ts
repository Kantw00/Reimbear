import { is, sql } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { expect } from 'vitest'
import type { Db } from '../../src/db/client.ts'
import { columnsIn } from './identity-catalog.ts'

// What every table of a company must keep to, whatever it holds. The tests of each group of tables share it.

type DeclaredTable = ReturnType<typeof getTableConfig>

/** The tables that a module of declarations exports. */
export function declaredTables(module: Record<string, unknown>): DeclaredTable[] {
  return Object.values(module)
    .filter((value) => is(value, PgTable))
    .map((table) => getTableConfig(table))
}

/** The columns as they are declared, written as `existingColumns` writes those of the database. */
export function declaredColumns(tables: readonly DeclaredTable[]): string[] {
  return tables
    .flatMap(({ schema, name, columns }) =>
      columns.map((column) => {
        const type = column.getSQLType().replace(', ', ',')
        return `${schema}.${name}.${column.name} ${type}${column.notNull ? ' not null' : ''}`
      }),
    )
    .sort()
}

/** The columns that these tables have in the database, as `<schema>.<table>.<column> <type>`, sorted. */
export async function existingColumns(superDb: Db, tables: readonly DeclaredTable[]): Promise<string[]> {
  const names = tables.map(({ schema, name }) => `${schema}.${name}`)
  const lines: string[] = []
  for (const schema of new Set(tables.map((table) => table.schema ?? 'public'))) {
    lines.push(...(await columnsIn(superDb, schema)).map((line) => `${schema}.${line}`))
  }
  return lines.filter((line) => names.includes(line.split('.').slice(0, 2).join('.'))).sort()
}

export type Reference = {
  name: string
  child: string
  parent: string
  columns: string[]
  parentColumns: string[]
}

/** Every reference that starts in the schema `app`, with its columns in order. */
export async function referencesInApp(superDb: Db): Promise<Reference[]> {
  const references = await superDb.execute<Reference>(sql`
    select c.conname as name, c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      array(select a.attname::text from unnest(c.conkey) with ordinality as k (num, place)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num order by place) as columns,
      array(select a.attname::text from unnest(c.confkey) with ordinality as k (num, place)
        join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.num order by place) as "parentColumns"
    from pg_constraint c join pg_class t on t.oid = c.conrelid
    where c.contype = 'f' and t.relnamespace = 'app'::regnamespace
    order by child, name`)
  return references.rows
}

/**
 * Makes a row of a company name a row of another one through each of the references, and expects that very reference to
 * refuse it. The company needs a row that has the reference already.
 *
 * `ofOther` is a row of the other company for each table that is referred to, and `loose` a row of the company that no
 * other row refers to, both by the name of the table.
 */
export async function expectForeignRowsRefused(
  superDb: Db,
  references: readonly Reference[],
  rows: { companyId: string; ofOther: Record<string, string>; loose: Record<string, string> },
): Promise<void> {
  expect(references.length).toBeGreaterThan(0)
  for (const { name, child, parent, columns } of references) {
    const column = columns.find((each) => each !== 'company_id') ?? ''
    const [childTable, named] = [sql.raw(child), sql.identifier(column)]
    const change = superDb.transaction(async (tx) => {
      // Without the triggers, which could refuse the row before the reference is checked.
      await tx.execute(sql`alter table ${childTable} disable trigger user`)
      const changed = await tx.execute(sql`
        update ${childTable} set ${named} = ${rows.ofOther[parent]} where ctid = (
          select t.ctid from ${childTable} as t where t.company_id = ${rows.companyId} and t.${named} is not null
          order by to_jsonb(t) ->> 'id' is not distinct from ${rows.loose[child] ?? ''} desc limit 1
        )`)
      expect(changed.rowCount, `a row with ${name}`).toBe(1)
    })
    await expect(change, name).rejects.toMatchObject({ cause: { code: '23503', constraint: name } })
  }
}
