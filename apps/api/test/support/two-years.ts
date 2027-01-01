import { createHash } from 'node:crypto'
import type { ReportState } from '@reimbear/core'
import type { PoolClient } from 'pg'
import { companyKey } from '../../src/crypto/secrets.ts'
import type { Db } from '../../src/db/client.ts'
import { key as masterKey } from '../valid-env.ts'
import { COMPANIES, FUNCTIONS, PEOPLE, SETTINGS, type Size } from './two-years/company.ts'
import { EXPENSES, LOOSE, MORE_LOOSE, MORE_REPORTS, PLACES, REPORTS, WAY } from './two-years/expenses.ts'
import { CHANGES, NOTICES, OTHER_EVENTS, writeEvents } from './two-years/history.ts'
import { writeMoney } from './two-years/money.ts'

// A company as it is after two years, for what has to stay quick then. It is written in a few statements of SQL, without
// the triggers and without the checks of the references: two-years.test.ts checks that what it says fits together.

/** How many small companies are in the same tables. The rows of others are what makes a missing index slow. */
export const NEIGHBOURS = 30
const FEW_NEIGHBOURS = 5

/** The same each time, so that two measures are of the same company. */
const idOf = (text: string): string =>
  createHash('md5')
    .update(text)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

const FIFTY: Size = {
  company_id: idOf('Two years'),
  name: 'Two years',
  people: 50,
  teams: 6,
  reports: 900,
  expenses: 5000,
  exports: 20,
  payments: 24,
  notices: 30_000,
  events: 60_000,
  changes: 300,
  is_large: true,
}
/**
 * With as many expenses for each person. Its notices and its log are not longer and its neighbours are fewer, because the
 * database has to fit in the memory: what grows here is what people spend.
 */
const TWO_HUNDRED: Size = { ...FIFTY, people: 200, teams: 12, reports: 3600, expenses: 20_000, exports: 80 }
/** By the number of people in the company. */
const COMPANY_SIZES = { 50: FIFTY, 200: TWO_HUNDRED } as const
const smallCompany = (_: unknown, index: number): Size => ({
  company_id: idOf(`Neighbour ${index}`),
  name: `Neighbour ${index}`,
  people: 12,
  teams: 2,
  reports: 60,
  expenses: null,
  exports: 3,
  payments: 4,
  notices: 1500,
  events: 3000,
  changes: 20,
  is_large: false,
})

export type LargeCompany = {
  id: string
  size: Size
  /** Everyone who is there, by number: first the administrator, two accountants and a manager for each team. */
  people: readonly string[]
  admin: string
  accountant: string
  /** Of the employee. */
  manager: string
  /** Who has most of the reports. */
  employee: string
}

/** Writes the company and its neighbours. It takes a handle made from `superuserUrl`, on a database without a row. */
export async function seedTwoYears(superDb: Db, count: keyof typeof COMPANY_SIZES = 50): Promise<LargeCompany> {
  const size = COMPANY_SIZES[count]
  const id = size.company_id
  const idsOf = (kind: string, count: number, from = 1) =>
    Array.from({ length: count }, (_, index) => idOf(`${kind}${id}${index + from}`))
  const people = idsOf('user', size.people)
  const key = await superDb.transaction((tx) => companyKey(tx, masterKey, id))
  const sizes = [size, ...Array.from({ length: count === 50 ? NEIGHBOURS : FEW_NEIGHBOURS }, smallCompany)]
  await writing(superDb, sizes, async (client) => {
    for (const part of [PEOPLE, SETTINGS, REPORTS, PLACES, LOOSE, EXPENSES, WAY]) await client.query(part)
    await writeMoney(client, key, idsOf('account', size.people + 1, 0))
    for (const part of [NOTICES, CHANGES, OTHER_EVENTS]) await client.query(part)
    const members = people.map((person) => idOf(`member${person}`))
    const subjects = {
      users: people,
      members,
      teams: idsOf('team', size.teams),
      reports: idsOf('report', size.reports),
    }
    await writeEvents(client, id, size.events, subjects)
  })
  const person = (number: number) => people[number - 1] ?? ''
  const employee = 4 + size.teams
  return {
    id,
    size,
    people,
    admin: person(1),
    accountant: person(2),
    manager: person(4 + ((employee + 1) % size.teams)),
    employee: person(employee),
  }
}

/** Adds reports in one state in which nothing was found, `count` for each of these people, and returns their ids. */
export async function addReports(
  superDb: Db,
  { size: company, people }: LargeCompany,
  { state, owners, size, count = 1 }: { state: ReportState; owners: readonly string[]; size: number; count?: number },
): Promise<string[]> {
  const asked = owners.flatMap((owner) => Array.from({ length: count }, () => people.indexOf(owner) + 1))
  const rows = asked.map((owner_n, index) => ({ place: index + 1, owner_n, state, size }))
  return writing(superDb, [company], async (client) => {
    await client.query(MORE_REPORTS, [JSON.stringify(rows)])
    for (const part of [PLACES, EXPENSES, WAY]) await client.query(part)
    return (await client.query<{ id: string }>('select id from r order by n')).rows.map((row) => row.id)
  })
}

/** Adds whole expenses in no report, each with a receipt that was read without a doubt, and returns their ids. */
export async function addExpenses(superDb: Db, { size, people }: LargeCompany, owner: string, count: number) {
  const rows = Array.from({ length: count }, (_, index) => ({ place: index + 1, owner_n: people.indexOf(owner) + 1 }))
  return writing(superDb, [size], async (client) => {
    await client.query(MORE_LOOSE, [JSON.stringify(rows)])
    await client.query(EXPENSES)
    return (await client.query<{ id: string }>('select id from place order by p')).rows.map((row) => row.id)
  })
}

async function writing<T>(superDb: Db, sizes: readonly Size[], write: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await superDb.$client.connect()
  try {
    await client.query('begin')
    // Without the triggers, those of the references included.
    await client.query("set local session_replication_role = 'replica'")
    // A moment falls on the day that it is where the company is.
    await client.query("set local time zone 'Europe/Zurich'")
    await client.query(FUNCTIONS)
    await client.query(COMPANIES, [JSON.stringify(sizes)])
    const result = await write(client)
    await client.query('commit')
    // The server does it by itself after a while.
    await client.query('analyze')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}
