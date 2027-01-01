import { createHash } from 'node:crypto'
import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { test } from 'vitest'
import openapi from '../../../../../packages/api-types/openapi.json' with { type: 'json' }
import { createDb } from '../../../src/db/client.ts'
import { createTestDatabase } from '../../support/postgres.ts'
import { startTestServer } from '../../support/server.ts'
import { COMPANIES, type Company, NEW_YORK } from './companies.ts'
import { TOWN } from './policy.ts'
import { type Filled, fill, nextAddress } from './story.ts'

// Makes what is in this folder. It runs in the code of version 1.1.0 and never here: SOURCE.md says how.

const HERE = import.meta.dirname
/** Who signs in is no matter of an update, and a session ends after some days. */
const LEFT_OUT = ['auth.session', 'auth.recovery_code', 'auth.rate_limit', 'auth.outbox']
/** Who signs in and how, or what belongs to no company. The last two are the amounts that states publish each year. */
const NOT_ASKED = /^\/(health|about|setup|sso|session|account|look|policy\/example|policy\/official-nights)\b/

test('the database that version 1.1.0 leaves, and what it answers', { timeout: 600_000 }, async () => {
  const database = await createTestDatabase()
  const superDb = createDb(database.superuserUrl)
  const server = await startTestServer(database, { env: { SIGNUPS: 'open' } })
  await storeRates()

  const filled = new Map<Company, Filled>()
  for (const company of COMPANIES) {
    const { companyId, people } = await fill(superDb, server, company)
    filled.set(company, { companyId, people })
    if (company.country === 'CH') await giveReadingKey({ companyId, people })
  }
  const tables: Record<string, unknown[]> = {}
  const { rows: names } = await superDb.execute<{ name: string }>(
    sql`select table_schema || '.' || table_name as name from information_schema.tables
        where table_type = 'BASE TABLE' and table_schema in ('app', 'auth', 'ref') order by 1`,
  )
  for (const { name } of names) {
    if (LEFT_OUT.includes(name)) continue
    const { rows } = await superDb.execute<{ row: unknown }>(sql`select to_jsonb(t) as row from ${sql.raw(name)} as t`)
    if (rows.length > 0) tables[name] = rows.map(({ row }) => row)
  }
  // Only now, because some answers are written into the activity log.
  const madeAt = new Date().toISOString()
  const answers: object[] = []
  for (const [company, one] of filled) answers.push(...(await ask(company, one)))
  const people = [...filled].flatMap(([{ country }, one]) =>
    one.people.map(({ who, id }) => ({ company: country, who, id })),
  )

  // One line for each row and for each answer, so that a difference between two of these files can be read.
  const lines = (rows: readonly unknown[]) => rows.map((row) => JSON.stringify(row)).join(',\n')
  const list = Object.entries(tables).map(([name, rows]) => `${JSON.stringify(name)}: [\n${lines(rows)}\n]`)
  writeFileSync(join(HERE, 'database.json'), `{\n${list.join(',\n')}\n}\n`)
  const head = `"madeAt": ${JSON.stringify(madeAt)},\n"people": [\n${lines(people)}\n]`
  writeFileSync(join(HERE, 'answers.json'), `{\n${head},\n"answers": [\n${lines(answers)}\n]\n}\n`)
  cpSync(server.env.FILES_DIR ?? '', join(HERE, 'files'), { recursive: true })
  await server.stop()
  await superDb.$client.end()
  await database.drop()

  /** What the two sources published in December 2026, for every day and month that the expenses are of. */
  async function storeRates(): Promise<void> {
    const days = ['2026-12-10', '2026-12-24', new Date().toISOString().slice(0, 10)]
    for (const day of days) {
      await superDb.execute(sql`insert into ref.exchange_rate (source, day, currency, per_euro) values
        ('ecb', ${day}, 'CHF', 0.9249), ('ecb', ${day}, 'JPY', 173.21), ('ecb', ${day}, 'USD', 1.0695)
        on conflict do nothing`)
    }
    await superDb.execute(sql`insert into ref.exchange_rate (source, day, currency, per_euro) values
      ('ec-monthly', '2026-12-01', 'CHF', 0.9157), ('ec-monthly', '2026-12-01', 'JPY', 174.81),
      ('ec-monthly', '2026-12-01', 'KES', 142.985), ('ec-monthly', '2026-12-01', 'KWD', 0.33846),
      ('ec-monthly', '2026-12-01', 'USD', 1.0957)`)
  }

  /** The key of a provider, which is encrypted with that of the company. Nobody is asked whether it works. */
  async function giveReadingKey({ companyId, people }: Filled): Promise<void> {
    const { readerFor } = server.deps
    server.deps.readerFor = (settings) => ({ ...readerFor(settings), checkKey: async () => ({ ok: true }) })
    const cookie = people.find(({ who }) => who === 'Ada')?.cookie
    const body = { key: 'an-invented-key-of-the-company' }
    const answer = await server.call('PUT', '/api/reading/key', { cookie, company: companyId, body })
    if (answer.statusCode >= 300) throw new Error(`The key was refused: ${answer.body}`)
  }

  /** Every question that the API answers, put by everybody of a company. */
  async function ask({ country, home }: Company, { companyId, people }: Filled): Promise<object[]> {
    type Parameter = { name: string; in: string; required?: boolean }
    const routes = Object.entries(openapi.paths as Record<string, { get?: { parameters?: Parameter[] } }>)
    const values: Record<string, string> = { day: '2026-12-11', currency: 'JPY' }
    const idsIn = async (table: string) =>
      (
        await superDb.execute<{ id: string }>(
          sql`select id from app.${sql.raw(table)} where company_id = ${companyId} order by id`,
        )
      ).rows.map(({ id }) => id)
    const named: Record<string, string[]> = {
      ...{ reports: await idsIn('report'), expenses: await idsIn('expense'), receipts: await idsIn('receipt') },
      ...{ exports: await idsIn('export'), payments: await idsIn('payment_batch') },
    }
    const states = ['approved', 'reviewed', 'exported', 'reimbursed'].map((state) => `state=${state}`)
    const leavesOn = 'leavesOn=2027-02-15'
    /** What is asked beside the bare question. */
    const more: Record<string, string[]> = {
      ...{ '/reports': states, '/expenses': ['receipts=true'] },
      '/policy/trip': [
        ...[`city=${home.cityId}&${leavesOn}`, `city=${NEW_YORK.cityId}&${leavesOn}`, `country=PT&${leavesOn}`],
        `country=${home.country}&town=${TOWN}`,
      ],
    }
    const given: object[] = []
    for (const [path, { get }] of routes) {
      const url = path.replace('/api', '')
      if (!get || NOT_ASKED.test(url)) continue
      // The pictures of a receipt are made by a service that does not run here, so there is none of any.
      if (url.endsWith('/pages/{page}')) continue
      const needed = (get.parameters ?? []).filter((each) => each.in === 'query' && each.required)
      const query = new URLSearchParams(needed.map(({ name }) => [name, values[name] ?? '']))
      const asked = new Set<string>()
      if (!url.includes('{')) {
        // With their receipts, the expenses are asked for once.
        if (url !== '/expenses') asked.add(`${url}${needed.length > 0 ? `?${query}` : ''}`)
        for (const one of more[url] ?? []) asked.add(`${url}?${one}`)
      } else {
        const [, kind = ''] = url.split('/')
        for (const id of named[kind] ?? ['2026']) {
          const one = url.replace(/\{(id|year)\}/, id)
          if (!url.endsWith('exports/{id}/file')) asked.add(one)
          else for (const format of ['csv', 'fec&closingDate=2026-12-31']) asked.add(`${one}?format=${format}`)
        }
      }
      for (const one of asked) {
        // Whoever has left is asked nothing, and Rosa sees what Marc does.
        for (const { who, cookie } of people.filter(({ who }) => !['Nora', 'Rosa'].includes(who))) {
          const answer = await server.call('GET', `/api${one}`, { cookie, company: companyId, ip: nextAddress() })
          const type = String(answer.headers['content-type'] ?? '')
          const sha256 = createHash('sha256').update(answer.rawPayload).digest('hex')
          const body = type.includes('json') ? answer.json() : { sha256 }
          given.push({ company: country, who, url: one, status: answer.statusCode, type, body })
        }
      }
    }
    return given
  }
})
