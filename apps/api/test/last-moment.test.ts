import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { accountingSettings, team } from '../src/db/expense-schema.ts'
import { seedExport } from './support/accounting.ts'
import { lockLog, untilWaiting } from './support/locks.ts'
import { newSwissIban, paymentTeam } from './support/payments.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

// Someone loses a right while their request waits for the activity log, which is the last thing that a change waits for.
// Whoever takes the right away records an event too, so one of the two always comes first.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

/** Nora is an accountant, Zoe an administrator and Mia a manager. Ada is in the first team, and is owed money. */
async function acme() {
  const people = await paymentTeam(superDb, server, {
    ada: ['employee'],
    mia: ['manager'],
    zoe: ['admin'],
    // A company always has an administrator, also once Zoe is none.
    yan: ['admin'],
  })
  const { company, account, send, ids } = people
  await superDb.insert(accountingSettings).values({
    companyId: company,
    ...{ employeesAccount: '2000', employeesAccountName: 'Employees', journal: 'EXP', journalName: 'Expenses' },
  })
  await account(null, newSwissIban())
  await account('ada', newSwissIban())
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId: company, name: 'Sales' })
  const joined = await send('zoe', 'PUT', `/api/teams/${teamId}/members`, { add: [ids.ada], remove: [] })
  expect(joined[0]).toBe(200)
  return { ...people, teamId }
}

type Company = Awaited<ReturnType<typeof acme>>
type Request = [method: string, url: string, body?: unknown]

const CHANGES: { name: string; who: 'nora' | 'zoe' | 'mia'; request: (company: Company) => Promise<Request> }[] = [
  {
    name: 'a team is made',
    who: 'zoe',
    request: async () => ['POST', '/api/teams', { id: randomUUID(), name: 'Bern' }],
  },
  {
    name: 'a team is changed',
    who: 'zoe',
    request: async ({ teamId }) => ['PATCH', `/api/teams/${teamId}`, { name: 'Bern' }],
  },
  {
    name: 'people enter a team',
    who: 'zoe',
    request: async ({ teamId, ids }) => ['PUT', `/api/teams/${teamId}/members`, { add: [ids.mia], remove: [ids.ada] }],
  },
  {
    name: 'a person gets a manager',
    who: 'zoe',
    request: async ({ ids }) => ['PATCH', `/api/people/${ids.ada}`, { managerId: ids.mia }],
  },
  {
    name: 'a person leaves their team',
    who: 'zoe',
    request: async ({ ids }) => ['PATCH', `/api/people/${ids.ada}`, { teamId: null }],
  },
  {
    name: 'a manager names a substitute',
    who: 'mia',
    request: async ({ ids, setMember }) => {
      await setMember('omar', { roles: ['manager'] })
      return ['PUT', '/api/people/me/substitute', { userId: ids.omar, from: '2026-01-01', until: '2026-01-31' }]
    },
  },
  {
    name: 'a payment is prepared',
    who: 'nora',
    request: async ({ owes, bodyOf }) => ['POST', '/api/payments', bodyOf([await owes('ada', 4650)])],
  },
  {
    name: 'the file of a payment is downloaded',
    who: 'nora',
    request: async ({ owes, prepared }) => ['GET', `/api/payments/${await prepared([await owes('ada', 4650)])}/file`],
  },
  {
    name: 'a payment is marked as reimbursed',
    who: 'nora',
    request: async ({ owes, prepared }) => [
      'POST',
      `/api/payments/${await prepared([await owes('ada', 4650)])}/reimbursed`,
    ],
  },
  {
    name: 'a payment is cancelled',
    who: 'nora',
    request: async ({ owes, prepared }) => [
      'POST',
      `/api/payments/${await prepared([await owes('ada', 4650)])}/cancel`,
      {},
    ],
  },
  {
    name: 'expenses are exported',
    who: 'nora',
    request: async ({ owes }) => {
      const { id } = await owes('ada', 4650, 'reviewed')
      return ['POST', '/api/exports', { id: randomUUID(), reportIds: [id] }]
    },
  },
  ...['file?format=csv', 'receipts'].map((file) => ({
    name: `an export is downloaded, ${file}`,
    who: 'nora' as const,
    request: async ({ owes, company }: Company): Promise<Request> => {
      const { id } = await seedExport(superDb, company, [(await owes('ada', 4650, 'reviewed')).id])
      return ['GET', `/api/exports/${id}/${file}`]
    },
  })),
  {
    name: 'a report is reversed',
    who: 'nora',
    request: async ({ owes }) => {
      const { id } = await owes('ada', 4650, 'reviewed')
      return ['POST', `/api/review/${id}/reverse`, { id: randomUUID(), reason: 'Paid by the card of the company' }]
    },
  },
]

/** Everything of the company that one of the changes writes, in one order. */
async function written(company: string): Promise<string[]> {
  const names = ['team', 'person_settings', 'payment_batch', 'payment_item', 'export', 'report', 'expense', 'notice']
  const rows = [...names, 'audit_event', 'setting_change'].map(async (name) => {
    const found = await superDb.execute<{ row: string }>(
      sql`select t::text as row from ${sql.raw(`app.${name}`)} as t where company_id = ${company} order by 1`,
    )
    return found.rows.map(({ row }) => `${name} ${row}`)
  })
  return (await Promise.all(rows)).flat()
}

test.each(CHANGES)('$name: not by someone who lost the right meanwhile', async ({ who, request }) => {
  const company = await acme()
  const [method, url, body] = await request(company)
  const before = await written(company.company)
  let answer: ReturnType<Company['request']> | undefined
  await superDb.transaction(async (tx) => {
    await lockLog(tx, company.company)
    answer = company.request(who, method, url, body)
    await untilWaiting(superDb, 1)
    await company.setMember(who, { roles: ['employee'] }, tx)
  })
  const { statusCode, body: said } = (await answer) ?? {}
  expect([statusCode, said]).toEqual([403, JSON.stringify({ code: 'FORBIDDEN' })])
  expect(await written(company.company)).toEqual(before)

  // The same request is right for someone who has the right.
  await company.setMember(who, { roles: ['manager', 'accountant', 'admin'] })
  expect((await company.request(who, method, url, body)).statusCode).toBeLessThan(300)
})
