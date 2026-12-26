import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { withCompany } from '../src/db/with-company.ts'
import { createOutbox, outboxRow } from '../src/jobs/outbox.ts'
import { raiseAlert } from '../src/security/alerts.ts'
import { queuedEmails, queuedTo, seedCompany, seedMember, seedPerson } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key } from './valid-env.ts'

let database: TestDatabase
let authDb: Db
let superDb: Db
let outbox: ReturnType<typeof createOutbox>
let acme: { id: string }
let ada: { id: string }
let fabien: { id: string }
let emil: { id: string }

// Acme has the administrators Ada and Fabien, the employee Emil and a former administrator. Bravo has its own.
beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  outbox = createOutbox(authDb, key, { error: () => {} })
  acme = await seedCompany(superDb, { name: 'Acme' })
  const bravo = await seedCompany(superDb, { name: 'Bravo' })
  ada = await seedPerson(superDb, { email: 'ada@acme.test' })
  fabien = await seedPerson(superDb, { email: 'fabien@acme.test', locale: 'fr' })
  emil = await seedPerson(superDb, { email: 'emil@acme.test', locale: 'de' })
  const former = await seedPerson(superDb, { email: 'former@acme.test' })
  const bruno = await seedPerson(superDb, { email: 'bruno@bravo.test' })
  await seedMember(superDb, acme.id, emil.id, ['employee', 'accountant'])
  await seedMember(superDb, acme.id, former.id, ['admin'], { removed: true })
  await seedMember(superDb, bravo.id, bruno.id, ['admin'])
  await seedMember(superDb, bravo.id, ada.id, ['employee'])
})

afterAll(async () => {
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

beforeEach(async () => {
  await superDb.delete(outboxRow)
  for (const admin of [ada, fabien]) {
    await superDb
      .insert(membership)
      .values({ companyId: acme.id, userId: admin.id, roles: ['admin'], origin: 'invitation' })
      .onConflictDoUpdate({ target: [membership.companyId, membership.userId], set: { roles: ['admin'] } })
  }
})

test('an alert goes to those who are administrators at that moment, each in their language', async () => {
  await withCompany(authDb, acme.id, async (tx) => {
    await raiseAlert(tx, outbox, { companyId: acme.id, kind: 'emergency-access' })
    await tx
      .update(membership)
      .set({ roles: ['employee'] })
      .where(eq(membership.userId, fabien.id))
    await raiseAlert(tx, outbox, { companyId: acme.id, kind: 'admin-removed', alsoTo: fabien.id })
    await raiseAlert(tx, outbox, { companyId: acme.id, kind: 'sso-changed' })
  })
  expect(await queuedTo(superDb, 'alert-emergency-access')).toEqual(['ada@acme.test', 'fabien@acme.test'])
  expect(await queuedTo(superDb, 'alert-admin-removed')).toEqual(['ada@acme.test', 'fabien@acme.test'])
  expect(await queuedTo(superDb, 'alert-sso-changed')).toEqual(['ada@acme.test'])

  const emails = await queuedEmails(superDb, 'alert-emergency-access')
  const data = { companyName: 'Acme' }
  expect(emails).toHaveLength(2)
  expect(emails).toContainEqual({ to: 'ada@acme.test', locale: 'en', template: 'alert-emergency-access', data })
  expect(emails).toContainEqual({ to: 'fabien@acme.test', locale: 'fr', template: 'alert-emergency-access', data })
})

test('an alert reaches one more person when it is about them, and nobody twice', async () => {
  await withCompany(authDb, acme.id, async (tx) => {
    await raiseAlert(tx, outbox, { companyId: acme.id, kind: 'admin-removed', alsoTo: emil.id })
    await raiseAlert(tx, outbox, { companyId: acme.id, kind: 'repeated-failures', alsoTo: ada.id })
  })
  expect(await queuedTo(superDb, 'alert-admin-removed')).toEqual([
    'ada@acme.test',
    'emil@acme.test',
    'fabien@acme.test',
  ])
  expect(await queuedTo(superDb, 'alert-repeated-failures')).toEqual(['ada@acme.test', 'fabien@acme.test'])
})

test('a change that is undone raises no alert', async () => {
  const change = withCompany(authDb, acme.id, async (tx) => {
    await raiseAlert(tx, outbox, { companyId: acme.id, kind: 'sso-changed' })
    throw new Error('the change is refused')
  })
  await expect(change).rejects.toThrow('the change is refused')
  expect(await queuedTo(superDb, 'alert-sso-changed')).toEqual([])
})
