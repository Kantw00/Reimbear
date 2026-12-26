import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { companyKey, decryptSecret } from '../src/crypto/secrets.ts'
import * as accountingSchema from '../src/db/accounting-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import { expense, receipt } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import {
  accountantBeside,
  type BankAccountInput,
  seedBankAccount,
  seedExport,
  seedLook,
  sha256Of,
  writeBatch,
} from './support/accounting.ts'
import {
  declaredColumns,
  declaredTables,
  existingColumns,
  expectForeignRowsRefused,
  referencesInApp,
} from './support/app-catalog.ts'
import { seedExpense, seedReport } from './support/expenses.ts'
import { rightsOf } from './support/identity-catalog.ts'
import { insertMember, insertPerson, insertTwoCompanies } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key as masterKey } from './valid-env.ts'

const {
  accountingExport,
  bankAccount,
  companyLook,
  exportItem,
  lookAsset,
  payment,
  paymentBatch,
  paymentItem,
  reading,
  readingSettings,
  readingUse,
} = accountingSchema

const DECLARED = declaredTables(accountingSchema)
const TABLES = DECLARED.map((table) => `app.${table.name}`)

const denied = { cause: { code: '42501' } }
const refusedWith = (code: string) => ({ cause: { code } })

let database: TestDatabase
let db: Db
let superDb: Db
/** Ada is a member of both companies, and Bob of B only. Carla is a member of A, and Dan its accountant. */
let A: string
let B: string
let ada: { id: string }
let bob: { id: string }
let carla: { id: string }
let dan: { id: string }
/** The account that A pays from. */
let companyAccount: string

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  superDb = createDb(database.superuserUrl)
  ;({ A, B, ada, bob } = await insertTwoCompanies(superDb))
  carla = await insertPerson(superDb, 'Carla')
  await insertMember(superDb, A, carla.id, ['employee'])
  dan = await insertPerson(superDb, 'Dan')
  await insertMember(superDb, A, dan.id, ['accountant'])
  companyAccount = await seedBankAccount(superDb, A, null, { enteredBy: ada.id })
})

afterAll(async () => {
  await Promise.all([db, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

const inA = <T>(change: (tx: Tx) => Promise<T>): Promise<T> => withCompany(db, A, change)

/** Resolves to 'ok', or to the code of the refusal. */
async function outcomeOf(change: Promise<unknown>): Promise<string> {
  try {
    await change
    return 'ok'
  } catch (error) {
    return errorCode(error)
  }
}

/** A new member of A, who has no bank account yet. */
async function newEmployee(): Promise<string> {
  const { id } = await insertPerson(superDb, 'Eve')
  await insertMember(superDb, A, id, ['employee'])
  return id
}

async function seedReceipt(companyId: string, ownerId: string): Promise<string> {
  const id = randomUUID()
  await superDb.insert(receipt).values({
    id,
    companyId,
    ownerId,
    originalName: 'lunch.jpg',
    mediaType: 'image/jpeg',
    byteSize: 1,
    sha256: sha256Of(id),
    objectKey: id,
  })
  return id
}

async function seedReading(companyId: string, receiptId: string): Promise<string> {
  const id = randomUUID()
  await superDb.insert(reading).values({ id, companyId, receiptId, provider: 'anthropic', state: 'done' })
  return id
}

type Paid = { reportId: string; ownerId: string; amount: number }

/** A report that was exported and waits to be paid, of Carla unless said. */
async function exportedReport(ownerId = carla.id): Promise<Paid> {
  const { id } = await seedReport(superDb, A, ownerId, { state: 'exported', expenses: [{}] })
  return { reportId: id, ownerId, amount: 4650 }
}

/** An exported report of Carla that comes to nothing, so that it can join a payment without changing its sum. */
async function emptyReport(): Promise<string> {
  return (await seedReport(superDb, A, carla.id, { state: 'exported', expenses: [] })).id
}

/** Pays each report by hand to its owner. */
const payReports = (tx: Tx, reports: readonly Paid[]) =>
  writeBatch(tx, A, {
    accountId: companyAccount,
    createdBy: dan.id,
    payments: reports.map(({ ownerId, ...paid }) => ({ personId: ownerId, reports: [paid] })),
  })

const closing = (state: 'reimbursed' | 'cancelled') => ({ state, closedBy: dan.id, closedAt: new Date() })
const closeBatch = (tx: Tx, id: string, state: 'reimbursed' | 'cancelled') =>
  tx.update(paymentBatch).set(closing(state)).where(eq(paymentBatch.id, id))
const release = (tx: Tx, reportId: string, releasedAt: Date | null = new Date()) =>
  tx.update(paymentItem).set({ releasedAt }).where(eq(paymentItem.reportId, reportId))

// ---------------------------------------------------------------------------------------------------------------------
// Companies and rights
// ---------------------------------------------------------------------------------------------------------------------

test('the declarations have the columns and types of the database, and the same columns may be null', async () => {
  expect(DECLARED).toHaveLength(11)
  expect(declaredColumns(DECLARED)).toEqual(await existingColumns(superDb, DECLARED))
})

describe('each table isolates companies, and a reference cannot cross them', () => {
  /** Rows that nothing refers to, by the name of their table. */
  async function seedLooseRows(companyId: string, ownerId: string, payer: string): Promise<Record<string, string>> {
    const { id: reportId, expenseIds } = await seedReport(superDb, companyId, ownerId, {
      state: 'exported',
      expenses: [{}],
    })
    const { id: batchId } = await superDb.transaction((tx) =>
      writeBatch(tx, companyId, {
        accountId: payer,
        createdBy: ownerId,
        payments: [{ personId: ownerId, reports: [{ reportId, amount: 4650 }] }],
      }),
    )
    const loosePayment = randomUUID()
    const other = await accountantBeside(superDb, companyId, [ownerId])
    await superDb.insert(payment).values({ id: loosePayment, companyId, batchId, personId: other, amount: 0 })
    return {
      'app.bank_account': await seedBankAccount(superDb, companyId, ownerId, { state: 'refused' }),
      'app.export': (await seedExport(superDb, companyId, [reportId])).id,
      'app.payment_batch': batchId,
      'app.payment': loosePayment,
      'app.report': reportId,
      'app.expense': expenseIds[0] ?? '',
      'app.receipt': await seedReceipt(companyId, ownerId),
      'app.reading': await seedReading(companyId, await seedReceipt(companyId, ownerId)),
    }
  }

  let ofB: Record<string, string>
  let looseInA: Record<string, string>

  /** Gives A what the loose rows lack: a row in every table, with every reference set in at least one of them. */
  async function fillCompany() {
    const { ownerId: personId, ...paid } = await exportedReport()
    const accountId = await seedBankAccount(superDb, A, personId)
    const payments = [{ personId, accountId, reports: [paid] }]
    const { id: batchId } = await inA((tx) =>
      writeBatch(tx, A, { accountId: companyAccount, createdBy: dan.id, payments }),
    )
    await inA((tx) => closeBatch(tx, batchId, 'reimbursed'))
    await superDb
      .update(paymentBatch)
      .set({ firstDownloadedAt: new Date(), downloadedBy: dan.id })
      .where(eq(paymentBatch.id, batchId))
    await seedLook(superDb, A)
    const image = { width: 1, height: 1, sha256: sha256Of('image'), byteSize: 1 }
    await superDb.insert(lookAsset).values({ ...image, companyId: A, kind: 'icon', objectKey: randomUUID() })
    await superDb.insert(readingSettings).values({ companyId: A, setBy: ada.id })
    await superDb
      .insert(readingUse)
      .values({ companyId: A, readingId: randomUUID(), personId: ada.id, reservedTokens: 6000 })
    const receiptId = await seedReceipt(A, ada.id)
    await seedExpense(superDb, A, ada.id, { receiptId, readingId: await seedReading(A, receiptId) })
  }

  beforeAll(async () => {
    looseInA = await seedLooseRows(A, ada.id, companyAccount)
    // Of the same person: only the company makes these rows someone else's.
    ofB = { ...(await seedLooseRows(B, ada.id, await seedBankAccount(superDb, B, null))), 'auth.membership': bob.id }
    await fillCompany()
  })

  test('a transaction of B sees no row of A, whatever the table', async () => {
    for (const table of TABLES) {
      const rowsOfA = sql`select from ${sql.raw(table)} where company_id = ${A}`
      expect((await superDb.execute(rowsOfA)).rows.length, table).toBeGreaterThan(0)
      expect((await withCompany(db, B, (tx) => tx.execute(rowsOfA))).rows, table).toEqual([])
    }
  })

  test('a row of A that names a row of B is refused by each reference', async () => {
    const references = (await referencesInApp(superDb)).filter(
      ({ child, parent }) => TABLES.includes(child) || TABLES.includes(parent),
    )
    expect(references.map(({ child, parent }) => `${child} → ${parent}`)).toContain('app.expense → app.reading')
    await expectForeignRowsRefused(superDb, references, { companyId: A, ofOther: ofB, loose: looseInA })
  })
})

test('each role has exactly its rights', async () => {
  expect(await rightsOf(superDb, 'reimbear_app', TABLES)).toEqual([
    'app.bank_account: INSERT, SELECT, UPDATE (decided_at, decided_by, held_at, state)',
    'app.company_look: INSERT, SELECT, UPDATE',
    'app.export: INSERT, SELECT',
    'app.export_item: INSERT, SELECT',
    'app.look_asset: DELETE, INSERT, SELECT',
    'app.payment: INSERT, SELECT',
    'app.payment_batch: INSERT, SELECT, UPDATE (cancel_reason, closed_at, closed_by, downloaded_by, first_downloaded_at, not_executed_confirmed, state)',
    'app.payment_item: INSERT, SELECT, UPDATE (released_at)',
    'app.reading: INSERT, SELECT, UPDATE (attempts, fields, finished_at, reason, state)',
    'app.reading_settings: INSERT, SELECT, UPDATE',
    'app.reading_use: INSERT, SELECT, UPDATE (input_tokens, output_tokens, unanswered_tokens)',
  ])
  for (const role of ['reimbear_auth', 'reimbear_jobs']) expect(await rightsOf(superDb, role, TABLES)).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------
// Bank accounts
// ---------------------------------------------------------------------------------------------------------------------

test('the details of an account are read with the key of its company and its own id only', async () => {
  const id = await seedBankAccount(superDb, A, await newEmployee())
  const [row] = await inA((tx) => tx.select().from(bankAccount).where(eq(bankAccount.id, id)))
  const key = await inA((tx) => companyKey(tx, masterKey, A))
  const stored = row?.detailsEncrypted ?? ''
  expect(JSON.parse(decryptSecret(key, stored, `bank_account:${id}`))).toMatchObject({ iban: 'CH7280005000088877766' })
  expect(() => decryptSecret(key, stored, `bank_account:${randomUUID()}`)).toThrow()
  expect(stored).not.toContain('CH72')
  expect(row?.ibanEnd).toBe('7766')
})

test('nobody decides on their own account, nor on one they entered, the company’s included', async () => {
  const eve = await newEmployee()
  const ofEve = await seedBankAccount(superDb, A, eve, { state: 'pending', enteredBy: ada.id })
  const ofCompany = await seedBankAccount(superDb, A, null, { state: 'pending', enteredBy: ada.id })
  const decide = (id: string, state: 'confirmed' | 'refused', decidedBy: string | null) =>
    outcomeOf(
      inA((tx) =>
        tx
          .update(bankAccount)
          .set({ state, decidedBy, decidedAt: decidedBy === null ? null : new Date() })
          .where(eq(bankAccount.id, id)),
      ),
    )
  for (const state of ['confirmed', 'refused'] as const) {
    expect(await decide(ofEve, state, eve)).toBe('23514')
    expect(await decide(ofEve, state, ada.id)).toBe('23514')
    expect(await decide(ofCompany, state, ada.id)).toBe('23514')
    // Without a name, it would not show who decided.
    expect(await decide(ofEve, state, null)).toBe('23514')
    expect(await decide(ofCompany, state, null)).toBe('23514')
  }
  // Nor can the row say that somebody else owns or entered it.
  for (const change of [{ ownerId: dan.id }, { enteredBy: dan.id }, { ibanEnd: '0000' }, { detailsEncrypted: '' }]) {
    const changed = inA((tx) => tx.update(bankAccount).set(change).where(eq(bankAccount.id, ofEve)))
    await expect(changed).rejects.toMatchObject(denied)
  }
  expect(await decide(ofEve, 'confirmed', dan.id)).toBe('ok')
  expect(await decide(ofCompany, 'refused', dan.id)).toBe('ok')
})

test('one confirmed and one pending account per person, and per company', async () => {
  const eve = await newEmployee()
  for (const [companyId, ownerId] of [
    [A, eve],
    [A, null],
    [B, null],
  ] as const) {
    const add = (input: BankAccountInput) => outcomeOf(seedBankAccount(superDb, companyId, ownerId, input))
    const confirmed = await superDb.$count(
      bankAccount,
      sql`company_id = ${companyId} and owner_id is not distinct from ${ownerId} and state = 'confirmed'`,
    )
    if (confirmed === 0) expect(await add({ state: 'confirmed' })).toBe('ok')
    expect(await add({ state: 'confirmed' })).toBe('23505')
    for (const state of ['replaced', 'replaced', 'refused', 'refused'] as const) expect(await add({ state })).toBe('ok')
    expect(await add({ state: 'pending' })).toBe('ok')
    expect(await add({ state: 'pending' })).toBe('23505')
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------------------------------------------------

test('a second export of an expense is refused by its key', async () => {
  const seeded = await seedReport(superDb, A, carla.id, { state: 'reviewed', expenses: [{}, {}] })
  const { id: exportId, firstEntry, lastEntry } = await seedExport(superDb, A, [seeded.id])
  expect(lastEntry).toBe(firstEntry + 1)
  const other = await seedReport(superDb, A, carla.id, { state: 'reviewed', expenses: [{}] })
  const [first = ''] = seeded.expenseIds
  const [fresh = ''] = other.expenseIds
  const add = (expenseId: string, entryNumber: number) =>
    inA((tx) => tx.insert(exportItem).values({ companyId: A, expenseId, exportId, entryNumber }))
  await expect(add(first, 1_000_000)).rejects.toMatchObject(refusedWith('23505'))
  // Nor does an entry number come twice.
  await expect(add(fresh, lastEntry)).rejects.toMatchObject(refusedWith('23505'))
  await expect(seedExport(superDb, A, [seeded.id])).rejects.toMatchObject(refusedWith('23505'))
  const ofExport = eq(exportItem.exportId, exportId)
  await expect(inA((tx) => tx.delete(exportItem).where(ofExport))).rejects.toMatchObject(denied)
  await expect(
    inA((tx) => tx.update(accountingExport).set({ total: 0 }).where(eq(accountingExport.id, exportId))),
  ).rejects.toMatchObject(denied)
  expect(await superDb.$count(exportItem, ofExport)).toBe(2)
})

// ---------------------------------------------------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------------------------------------------------

test('a report is in one live batch, and free again when released', async () => {
  const paid = await exportedReport()
  const { id } = await inA((tx) => payReports(tx, [paid]))
  const again = () => outcomeOf(inA((tx) => payReports(tx, [paid])))
  expect(await again()).toBe('23505')
  await inA(async (tx) => {
    await closeBatch(tx, id, 'cancelled')
    expect(await outcomeOf(tx.transaction((inner) => payReports(inner, [paid])))).toBe('23505')
    await release(tx, paid.reportId)
  })
  expect(await again()).toBe('ok')
  expect(await again()).toBe('23505')
})

test('an item is released with its cancelled batch only, and never taken back', async () => {
  const paid = await exportedReport()
  const { id, paymentIds } = await inA((tx) => payReports(tx, [paid]))
  const released = (releasedAt: Date | null) => outcomeOf(inA((tx) => release(tx, paid.reportId, releasedAt)))
  expect(await released(new Date())).toBe('RB016')
  await inA((tx) => closeBatch(tx, id, 'cancelled'))
  expect(await released(new Date('2026-12-26T10:00:00Z'))).toBe('ok')
  expect(await released(null)).toBe('RB016')
  expect(await released(new Date())).toBe('RB016')

  const reimbursed = await exportedReport()
  const batch = await inA((tx) => payReports(tx, [reimbursed]))
  await inA((tx) => closeBatch(tx, batch.id, 'reimbursed'))
  expect(await outcomeOf(inA((tx) => release(tx, reimbursed.reportId)))).toBe('RB016')

  // Nor does an item join a batch that is closed, or come as released already.
  const reportId = await emptyReport()
  const join = (paymentId = '', releasedAt: Date | null = null) =>
    outcomeOf(
      inA((tx) =>
        tx.insert(paymentItem).values({ companyId: A, paymentId, reportId, personId: carla.id, amount: 0, releasedAt }),
      ),
    )
  expect(await join(paymentIds[0])).toBe('RB016')
  expect(await join(batch.paymentIds[0])).toBe('RB016')
  const open = await inA(async (tx) => payReports(tx, [await exportedReport()]))
  expect(await join(open.paymentIds[0], new Date())).toBe('RB016')
  expect(await join(open.paymentIds[0])).toBe('ok')
})

test('an item cannot pay someone else’s report, nor a payment go to someone else’s account', async () => {
  const [ofAda, ofCarla] = [await exportedReport(ada.id), await exportedReport()]
  const reports = [{ ...ofAda, ownerId: carla.id }]
  await expect(inA((tx) => payReports(tx, reports))).rejects.toMatchObject(refusedWith('23503'))
  const { paymentIds } = await inA((tx) => payReports(tx, [ofCarla]))
  const item = { companyId: A, paymentId: paymentIds[0] ?? '', reportId: ofAda.reportId, amount: 4650 }
  for (const personId of [ada.id, carla.id]) {
    const added = inA((tx) => tx.insert(paymentItem).values({ ...item, personId }))
    await expect(added).rejects.toMatchObject(refusedWith('23503'))
  }

  const eve = await newEmployee()
  const accountOfEve = await seedBankAccount(superDb, A, eve)
  const transfer = async (personId: string, accountId: string | null) => {
    const { reportId } = await exportedReport(personId)
    return outcomeOf(
      inA(async (tx) => {
        const { id: batchId } = await payReports(tx, [])
        const id = randomUUID()
        await tx.insert(payment).values({ id, companyId: A, batchId, personId, accountId, amount: 4650 })
        await tx.insert(paymentItem).values({ companyId: A, paymentId: id, reportId, personId, amount: 4650 })
      }),
    )
  }
  expect(await transfer(carla.id, accountOfEve)).toBe('23503')
  expect(await transfer(carla.id, companyAccount)).toBe('23503')
  // A transfer that has no account would be missing from the file.
  expect(await transfer(eve, null)).toBe('23514')
  expect(await transfer(eve, accountOfEve)).toBe('ok')
})

test('a batch has one payment for each person, and none below zero', async () => {
  const { id: batchId } = await inA(async (tx) => payReports(tx, [await exportedReport()]))
  const add = (personId: string, amount: number) =>
    outcomeOf(inA((tx) => tx.insert(payment).values({ companyId: A, batchId, personId, amount, byHand: true })))
  expect(await add(carla.id, 1)).toBe('23505')
  expect(await add(ada.id, -1)).toBe('23514')
  expect(await add(ada.id, 0)).toBe('ok')
})

test('a batch that was paid stays, and its file, hash and account never change', async () => {
  const { id } = await inA(async (tx) => payReports(tx, [await exportedReport()]))
  const ofBatch = eq(paymentBatch.id, id)
  const change = (values: Partial<typeof paymentBatch.$inferInsert>) =>
    outcomeOf(inA((tx) => tx.update(paymentBatch).set(values).where(ofBatch)))
  const fixed = [
    { fileEncrypted: Buffer.from('other') },
    { fileSha256: sha256Of('other') },
    { bodySha256: sha256Of('other') },
    { accountId: randomUUID() },
    { executeOn: '2026-12-29' },
    { createdBy: ada.id },
  ]
  for (const values of fixed) expect(await change(values), Object.keys(values).join()).toBe('42501')
  // Whoever closes it is named.
  expect(await change({ state: 'reimbursed' })).toBe('23514')
  expect(await change({ firstDownloadedAt: new Date(), downloadedBy: dan.id })).toBe('ok')
  // Else a batch whose file has left could be cancelled as if it had not.
  expect(await change({ firstDownloadedAt: null, downloadedBy: null })).toBe('RB016')
  expect(await change(closing('reimbursed'))).toBe('ok')

  expect(await change(closing('cancelled'))).toBe('RB016')
  expect(await change({ state: 'prepared', closedBy: null, closedAt: null })).toBe('RB016')
  expect(await change({ closedBy: ada.id })).toBe('RB016')
  for (const values of fixed) expect(await change(values), Object.keys(values).join()).toBe('42501')
  for (const table of [paymentBatch, payment, paymentItem]) {
    await expect(inA((tx) => tx.delete(table))).rejects.toMatchObject(denied)
  }
})

test('a batch starts as prepared, and a cancelled one never comes back', async () => {
  const [row] = await superDb.select().from(paymentBatch).where(eq(paymentBatch.companyId, A)).limit(1)
  if (!row) throw new Error('There is no batch')
  const add = async (values: Partial<typeof paymentBatch.$inferInsert>) => {
    const id = randomUUID()
    const base = { ...row, state: 'prepared', closedBy: null, closedAt: null, id } as const
    return {
      id,
      outcome: await outcomeOf(
        inA(async (tx) =>
          tx.insert(paymentBatch).values({ ...base, number: await nextNumber(tx, A, 'batch'), ...values }),
        ),
      ),
    }
  }
  expect((await add(closing('reimbursed'))).outcome).toBe('RB016')
  expect((await add(closing('cancelled'))).outcome).toBe('RB016')
  const { id, outcome } = await add({})
  expect(outcome).toBe('ok')
  await inA((tx) => closeBatch(tx, id, 'cancelled'))
  for (const values of [closing('reimbursed'), { state: 'prepared', closedBy: null, closedAt: null } as const]) {
    const changed = inA((tx) => tx.update(paymentBatch).set(values).where(eq(paymentBatch.id, id)))
    await expect(changed).rejects.toMatchObject(refusedWith('RB016'))
  }
})

test('a batch that is reimbursed and cancelled at the same moment is one of them', async () => {
  for (let round = 0; round < 20; round++) {
    const { id } = await inA((tx) => payReports(tx, []))
    const outcomes = await Promise.all(
      (['reimbursed', 'cancelled'] as const).map((state) => outcomeOf(inA((tx) => closeBatch(tx, id, state)))),
    )
    expect(outcomes.sort()).toEqual(['RB016', 'ok'])
  }
})

test('an item is judged on what another transaction is doing to its batch', async () => {
  const joinLate = async (open: (tx: Tx) => Promise<string>) => {
    const reportId = await emptyReport()
    const written = Promise.withResolvers<string>()
    const [, late] = await Promise.all([
      inA(async (tx) => {
        written.resolve(await open(tx))
        await sleep(100)
      }),
      written.promise.then((paymentId) =>
        outcomeOf(
          inA((tx) =>
            tx
              .insert(paymentItem)
              .values({ companyId: A, paymentId, reportId, personId: carla.id, amount: 0 })
              // Keeps the statement open until the other transaction is committed. The references, checked at its end,
              // then find the payment.
              .returning({ waited: sql`pg_sleep(0.4)` }),
          ),
        ),
      ),
    ])
    return late
  }
  const reports = [await exportedReport()]
  const { id, paymentIds } = await inA((tx) => payReports(tx, reports))
  const closed = await joinLate(async (tx) => {
    await closeBatch(tx, id, 'reimbursed')
    return paymentIds[0] ?? ''
  })
  expect(closed).toBe('RB016')

  const others = [await exportedReport()]
  const writtenAndClosed = await joinLate(async (tx) => {
    const batch = await payReports(tx, others)
    await closeBatch(tx, batch.id, 'reimbursed')
    return batch.paymentIds[0] ?? ''
  })
  // The second code if the machine is so busy that the batch was committed first.
  expect(['23503', 'RB016']).toContain(writtenAndClosed)
})

// ---------------------------------------------------------------------------------------------------------------------
// Look and reading
// ---------------------------------------------------------------------------------------------------------------------

test('a company has one look, and what is published says by whom', async () => {
  await seedLook(superDb, B, { published: null })
  const ofB = eq(companyLook.companyId, B)
  expect(await superDb.select().from(companyLook).where(ofB)).toMatchObject([{ published: null, version: 0 }])
  const publish = (values: Partial<typeof companyLook.$inferInsert>) =>
    outcomeOf(withCompany(db, B, (tx) => tx.update(companyLook).set(values).where(ofB)))
  expect(await publish({ published: { name: 'B' } })).toBe('23514')
  expect(await publish({ published: { name: 'B' }, publishedAt: new Date(), publishedBy: bob.id, version: 1 })).toBe(
    'ok',
  )
})

test('a key for reading is stored with its last characters, or not at all', async () => {
  await superDb.insert(readingSettings).values({ companyId: B })
  const ofB = eq(readingSettings.companyId, B)
  expect(await superDb.select().from(readingSettings).where(ofB)).toMatchObject([
    { provider: 'anthropic', keyEncrypted: null, state: 'off', monthlyTokenLimit: 10_000_000, dailyPerPerson: 50 },
  ])
  const set = (values: Partial<typeof readingSettings.$inferInsert>) =>
    outcomeOf(withCompany(db, B, (tx) => tx.update(readingSettings).set(values).where(ofB)))
  expect(await set({ keyEncrypted: 'v1.sealed' })).toBe('23514')
  expect(await set({ keyEncrypted: 'v1.sealed', keyEnd: 'abcde' })).toBe('23514')
  expect(await set({ keyEncrypted: 'v1.sealed', keyEnd: 'abcd', state: 'untested' })).toBe('ok')
})

test('a receipt is read once at a time, and its readings go with it while what they used stays', async () => {
  const receiptId = await seedReceipt(A, ada.id)
  const add = (state: 'waiting' | 'running' | 'done' | 'failed') =>
    outcomeOf(inA((tx) => tx.insert(reading).values({ companyId: A, receiptId, provider: 'anthropic', state })))
  for (const state of ['done', 'failed', 'done', 'waiting'] as const) expect(await add(state)).toBe('ok')
  for (const state of ['waiting', 'running'] as const) expect(await add(state)).toBe('23505')

  const [row] = await superDb.select().from(reading).where(eq(reading.receiptId, receiptId)).limit(1)
  const readingId = row?.id ?? ''
  await inA((tx) => tx.insert(readingUse).values({ companyId: A, readingId, personId: ada.id, reservedTokens: 6000 }))
  await inA((tx) => tx.delete(receipt).where(eq(receipt.id, receiptId)))
  expect(await superDb.$count(reading, eq(reading.receiptId, receiptId))).toBe(0)
  expect(await superDb.$count(readingUse, eq(readingUse.readingId, readingId))).toBe(1)
})

test('an expense keeps the reading of its own receipt only', async () => {
  const [own, other] = [await seedReceipt(A, ada.id), await seedReceipt(A, ada.id)]
  const id = await seedExpense(superDb, A, ada.id, { receiptId: own })
  const keep = async (values: Partial<typeof expense.$inferInsert>) =>
    outcomeOf(inA((tx) => tx.update(expense).set(values).where(eq(expense.id, id))))
  expect(await keep({ readingId: await seedReading(A, other) })).toBe('23503')
  const readingId = await seedReading(A, own)
  expect(await keep({ readingId })).toBe('ok')
  expect(await keep({ receiptId: other })).toBe('23503')
  expect(await keep({ receiptId: null })).toBe('23514')
  expect(await keep({ receiptId: null, readingId: null })).toBe('ok')
})
