import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { auditEvent } from '../src/db/schema.ts'
import { lockCompany, withCompany } from '../src/db/with-company.ts'
import type { Deps } from '../src/deps.ts'
import { type AccountAction, outboxRow } from '../src/jobs/outbox.ts'
import { queuedTo, seedCompany, seedMember, seedPerson } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, countEvents } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

const FAILURES = 'account.sign-in.repeated-failures'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let deps: Deps
let acme: { id: string }
let bravo: { id: string }
let former: { id: string }
let ada: { id: string }
let emil: { id: string }

/** The ids of the emails that were handed to the queue, which sends none of them. */
const handedOver: string[] = []

// Ada is an administrator of Acme and an employee of Bravo, and has left a third company. Emil is an employee of Acme.
beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  deps = server.deps
  await deps.outbox.connect(
    { send: async (_queue, { id }) => void handedOver.push(id), work: async () => {}, stop: async () => {} },
    { send: async () => {}, close: () => {} },
  )

  acme = await seedCompany(superDb, { name: 'Acme' })
  bravo = await seedCompany(superDb, { name: 'Bravo' })
  former = await seedCompany(superDb, { name: 'Former' })
  ada = await seedPerson(superDb, { email: 'ada@acme.test' })
  emil = await seedPerson(superDb, { email: 'emil@acme.test' })
  const admin = await seedPerson(superDb, { email: 'admin@bravo.test' })
  await seedMember(superDb, acme.id, ada.id, ['admin'])
  await seedMember(superDb, acme.id, emil.id, ['employee'])
  await seedMember(superDb, bravo.id, ada.id, ['employee'])
  await seedMember(superDb, bravo.id, admin.id, ['admin'])
  await seedMember(superDb, former.id, admin.id, ['admin'])
  await seedMember(superDb, former.id, ada.id, ['employee'], { removed: true })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await deps.outbox.dispatch()
  await superDb.delete(outboxRow)
  await superDb.delete(auditEvent)
  handedOver.length = 0
})

/** Reports what happened to an account, and hands it to its handler. Returns how many rows were handled. */
async function happens(userId: string, action: AccountAction): Promise<number> {
  await deps.authDb.transaction((tx) => deps.outbox.queueWork(tx, { kind: 'account-event', userId, action }))
  return deps.outbox.dispatch()
}

test('an account event reaches the log of every company of the person, and repeated failures are told once a day', async () => {
  for (let time = 0; time < 2; time++) await happens(ada.id, 'sign-in.repeated-failures')
  for (const company of [acme, bravo]) expect(await countEvents(superDb, company.id, FAILURES)).toBe(1)
  expect(await queuedTo(superDb, 'alert-repeated-failures')).toEqual(['ada@acme.test', 'admin@bravo.test'])
  // Nobody asks for another pass: the handler does.
  await expect.poll(() => handedOver.length).toBe(2)
})

test('an event names the person as the one who acted and the one concerned, and nothing else', async () => {
  await happens(ada.id, 'password.changed')
  const events = await superDb.select().from(auditEvent)
  expect(events.map((event) => event.companyId).sort()).toEqual([acme.id, bravo.id].sort())
  for (const event of events) {
    expect(event).toMatchObject({ action: 'account.password.changed', actorId: ada.id, targetId: ada.id, data: {} })
  }
})

test('a change of name is in the log of each company, with the old and the new name', async () => {
  const data = { previousName: 'Someone', name: 'Eve' }
  const work = { kind: 'account-event', userId: ada.id, action: 'name.changed', data } as const
  await deps.authDb.transaction((tx) => deps.outbox.queueWork(tx, work))
  await deps.outbox.dispatch()
  const events = await superDb.select().from(auditEvent)
  expect(events.map((event) => event.companyId).sort()).toEqual([acme.id, bravo.id].sort())
  for (const event of events) {
    expect(event).toMatchObject({ action: 'account.name.changed', actorId: ada.id, targetId: ada.id, data })
  }
})

test('every other event is recorded each time, without an alert', async () => {
  for (let time = 0; time < 2; time++) await happens(ada.id, 'second-factor.reset')
  expect(await actionsOf(superDb, acme.id)).toEqual(['account.second-factor.reset', 'account.second-factor.reset'])
  expect((await superDb.select().from(outboxRow)).filter((row) => row.kind === 'email')).toEqual([])
})

test('a company that the person has left is told nothing', async () => {
  await happens(ada.id, 'sign-in.repeated-failures')
  expect(await actionsOf(superDb, former.id)).toEqual([])
})

test('the event of a person without a company is handled, and recorded nowhere', async () => {
  const alone = await seedPerson(superDb, { email: `${randomUUID()}@alone.test` })
  expect(await happens(alone.id, 'password.changed')).toBe(1)
  expect(await superDb.select().from(auditEvent)).toEqual([])
})

test('repeated failures are told again after a day, and for each person apart', async () => {
  await happens(ada.id, 'sign-in.repeated-failures')
  await happens(emil.id, 'sign-in.repeated-failures')
  expect(await countEvents(superDb, acme.id, FAILURES)).toBe(2)

  await superDb.update(auditEvent).set({ occurredAt: sql`now() - interval '23 hours 59 minutes'` })
  await happens(ada.id, 'sign-in.repeated-failures')
  expect(await countEvents(superDb, acme.id, FAILURES)).toBe(2)

  await superDb.update(auditEvent).set({ occurredAt: sql`now() - interval '24 hours 1 minute'` })
  await happens(ada.id, 'sign-in.repeated-failures')
  expect(await countEvents(superDb, acme.id, FAILURES)).toBe(3)
  // Ada administers Acme: she was told of her own failures twice, and of those of Emil.
  expect((await queuedTo(superDb, 'alert-repeated-failures')).filter((to) => to === 'ada@acme.test')).toHaveLength(3)
})

test('repeated failures that another server is recording at that moment are not told again', async () => {
  const event = { companyId: acme.id, actorId: emil.id, action: FAILURES, targetId: emil.id }
  let handled: Promise<number> | undefined
  await withCompany(deps.authDb, acme.id, async (tx) => {
    await lockCompany(tx, acme.id)
    await deps.audit.recordEvent(tx, event)
    handled = happens(emil.id, 'sign-in.repeated-failures')
    await untilWaiting(superDb, 1)
  })
  expect(await handled).toBe(1)
  expect(await countEvents(superDb, acme.id, FAILURES)).toBe(1)
  expect(await queuedTo(superDb, 'alert-repeated-failures')).toEqual([])
})
