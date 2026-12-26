import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { hashPassword } from '../src/auth/passwords.ts'
import { bankAccount, companyLook } from '../src/db/accounting-schema.ts'
import { authUser, membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { accountingSettings, category, mileageRate, notice, settingChange } from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

// A change of the rights of a person records an event too. A request that waits for the activity log behind that change
// has passed every other lock, and is still refused.

const PASSWORD = 'a long enough password'
/** Of `PASSWORD`: hashing is slow on purpose. */
let passwordHash: string
let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  passwordHash = await hashPassword(PASSWORD)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

let company: string
let actor: { id: string; cookie: string }
let ada: string

async function join(name: string, roles: Role[]): Promise<{ id: string; cookie: string }> {
  const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name })
  await superDb.update(authUser).set({ passwordHash }).where(eq(authUser.id, id))
  await seedMember(superDb, company, id, roles)
  return { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

const send = (method: string, path: string, body?: object) =>
  server.call(method, `/api${path}`, { cookie: actor.cookie, company, body })

beforeEach(async () => {
  company = (await seedCompany(superDb)).id
  actor = await join('Nora', ['admin', 'accountant'])
  ada = (await join('Ada', ['employee', 'admin'])).id
  // The first call of each area makes what the company starts with.
  for (const path of ['/accounting-settings', '/company-account'])
    expect((await send('GET', path)).statusCode).toBe(200)
})

/** Everything that the requests below can write. */
async function written() {
  const tables = [companyLook, accountingSettings, category, mileageRate, bankAccount, notice, settingChange] as const
  return Promise.all(tables.map((table) => superDb.select().from(table).where(eq(table.companyId, company))))
}

const address = { street: 'Rosenauweg', buildingNumber: '4', postCode: '8036', town: 'Zurich', country: 'CH' }
const account = { iban: 'CH7280005000088877766', name: 'Acme', address, password: PASSWORD }
const rate = { vehicleKind: 'car', fromDay: '2099-01-01', perKm: '0.75' }

/** An account of Ada that waits. What it holds is not read when it is decided on. */
async function waitingAccount(): Promise<string> {
  const id = randomUUID()
  await superDb.insert(bankAccount).values({
    id,
    companyId: company,
    ownerId: ada,
    detailsEncrypted: 'nothing',
    ibanEnd: '7766',
    enteredBy: ada,
  })
  return id
}

async function futureRate(): Promise<string> {
  const answer = await send('PUT', '/mileage/rates', rate)
  expect(answer.statusCode).toBe(200)
  return answer.json().id
}

type Request = [method: string, path: string, body?: object]
const REQUESTS: Record<string, () => Request | Promise<Request>> = {
  'publishing the look': () => ['POST', '/look/publish'],
  'going back to the look of Reimbear': () => ['POST', '/look/reset'],
  'changing the accounting settings': () => ['PATCH', '/accounting-settings', { journal: 'EX' }],
  'adding a category': () => ['POST', '/categories', { id: randomUUID(), name: 'Tools' }],
  'setting a mileage rate': () => ['PUT', '/mileage/rates', rate],
  'deleting a mileage rate': async () => ['DELETE', `/mileage/rates/${await futureRate()}`],
  'entering the account of the company': () => ['PUT', '/company-account', account],
  'refusing an account': async () => ['POST', `/bank-accounts/${await waitingAccount()}/refuse`],
  'confirming an account': async () => [
    'POST',
    `/bank-accounts/${await waitingAccount()}/confirm`,
    { password: PASSWORD },
  ],
  'reading the accounts that wait': () => ['GET', '/bank-accounts/pending'],
}

test.each(Object.keys(REQUESTS))(
  '%s is refused to someone who loses the right while it waits for the log',
  async (name) => {
    const request = await REQUESTS[name]?.()
    if (!request) throw new Error('There is no such request')
    const attempt = async (roles: Role[]) => {
      let answer: ReturnType<typeof send> | undefined
      await superDb.transaction(async (tx) => {
        await tx
          .update(membership)
          .set({ roles })
          .where(and(eq(membership.companyId, company), eq(membership.userId, actor.id)))
        await server.deps.audit.recordEvent(tx, { companyId: company, actorId: ada, action: 'member.changed' })
        answer = send(...request)
        await untilWaiting(superDb, 1)
      })
      if (!answer) throw new Error('Nothing was sent')
      return answer
    }
    const before = await written()
    const refused = await attempt(['employee'])
    expect([refused.statusCode, refused.json()]).toEqual([403, { code: 'FORBIDDEN' }])
    expect(await written()).toEqual(before)
    const events = await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, company))
    expect(events.at(-1)?.action).toBe('member.changed')

    // A change of roles that leaves the right holds nothing up.
    await superDb
      .update(membership)
      .set({ roles: ['admin', 'accountant'] })
      .where(and(eq(membership.companyId, company), eq(membership.userId, actor.id)))
    expect((await attempt(['admin', 'accountant', 'manager'])).statusCode).toBeLessThan(300)
  },
)
