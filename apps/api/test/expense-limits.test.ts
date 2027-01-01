import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expense } from '../src/db/expense-schema.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { buyersIn } from './support/purchases.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let ada: Awaited<ReturnType<typeof buyersIn>>['first']
let ben: typeof ada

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

beforeEach(async () => {
  ;({ first: ada, second: ben } = await buyersIn(server, superDb, 'CH', ['Ada', 'Ben']))
})

const add = (who: typeof ada, id: string = randomUUID()) => who.send('POST', '/expenses', { id })

/** Writes empty expenses of Ada, sent or not. */
const seed = (count: number, lockedAt: Date | null = null) =>
  superDb.execute(sql`
    insert into app.expense (company_id, owner_id, kind, locked_at)
    select ${ada.company}, ${ada.id}, 'purchase', ${lockedAt?.toISOString() ?? null}::timestamptz
    from generate_series(1, ${count}::int)`)

test('a person keeps at most 2,000 expenses that were never sent', async () => {
  const vehicleId = await ada.addVehicle({ optionId: null })
  await seed(1_998)
  await seed(500, new Date())
  const last = randomUUID()
  // At the same moment, only two find room.
  const answers = await Promise.all([add(ada, last), add(ada), add(ada), add(ada)])
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 201, 409, 409])
  const full = { status: 409, body: { code: 'TOO_MANY_UNSENT_EXPENSES' } }
  expect(await add(ada)).toEqual(full)
  const trip = { id: randomUUID(), vehicleId, spentOn: '2026-12-01', metres: 1_000, from: 'Bern', to: 'Thun' }
  expect(await ada.send('POST', '/mileage', trip)).toEqual(full)
  expect((await add(ben)).status).toBe(201)

  const [kept] = await superDb.select({ id: expense.id }).from(expense).where(eq(expense.ownerId, ada.id)).limit(1)
  const stored = answers[0]?.status === 201 ? last : (kept?.id ?? '')
  // One that is sent again takes no more room.
  expect((await add(ada, stored)).status).toBe(200)
  expect((await ada.send('DELETE', `/expenses/${stored}`)).status).toBe(204)
  expect((await add(ada)).status).toBe(201)
})

// Three hundred requests one after the other: this counts them and does not measure them, so a busy computer gets the time.
test('a person adds at most 300 expenses in an hour, in each company', { timeout: 90_000 }, async () => {
  const vehicleId = await ada.addVehicle({ optionId: null })
  const again = randomUUID()
  for (let count = 0; count < 299; count++) {
    expect((await add(ada, count === 0 ? again : undefined)).status).toBe(201)
    // What adds nothing does not count: neither one that is sent again, nor one that is refused.
    if (count < 5) expect((await add(ada, again)).status).toBe(200)
    if (count < 5) expect((await ada.buy({ currency: 'XXX' })).status).toBe(422)
  }
  const trip = { id: randomUUID(), vehicleId, spentOn: '2026-12-01', metres: 1_000, from: 'Bern', to: 'Thun' }
  expect((await ada.send('POST', '/mileage', trip)).status).toBe(201)
  const refused = { status: 429, body: { code: 'TOO_MANY_NEW_EXPENSES', retryAfter: expect.any(Number) } }
  expect(await add(ada)).toEqual(refused)
  expect(await ada.send('POST', '/mileage', { ...trip, id: randomUUID() })).toEqual(refused)
  expect((await add(ben)).status).toBe(201)
})
