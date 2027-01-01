import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bankAccount, payment, paymentBatch, paymentItem } from '../src/db/accounting-schema.ts'
import { authUser, membership } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import { report } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import { type PaymentInput, seedBankAccount, writeBatch, writePayments } from './support/accounting.ts'
import { seedReport } from './support/expenses.ts'
import { insertMember, insertPerson, insertTwoCompanies } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'

// What the database refuses by itself when money is paid, whatever the code does. Every refusal stands beside the same
// change made rightly, and is also tried against another transaction that is not committed yet.

let database: TestDatabase
/** The role of the product. */
let db: Db
let superDb: Db
let A: string
let B: string
/** Two accountants of A. */
let dan: { id: string }
let noa: { id: string }
/** The account that A pays from. */
let companyAccount: string

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  superDb = createDb(database.superuserUrl)
  ;({ A, B } = await insertTwoCompanies(superDb))
  dan = await insertPerson(superDb, 'Dan')
  await insertMember(superDb, A, dan.id, ['accountant'])
  noa = await insertPerson(superDb, 'Noa')
  await insertMember(superDb, A, noa.id, ['accountant'])
  companyAccount = await seedBankAccount(superDb, A, null)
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

const tryInA = (change: (tx: Tx) => Promise<unknown>): Promise<string> => outcomeOf(inA(change))

/** Whether a transaction of this database waits for the lock of another one, or in a statement kept open. */
async function isHeld(): Promise<boolean> {
  const { rows } = await superDb.execute(sql`
    select from pg_stat_activity
    where datname = current_database() and (wait_event_type = 'Lock' or wait_event = 'PgSleep')`)
  return rows.length > 0
}

/**
 * Makes the first change, and the second one while the first is not committed. The first is committed once the second
 * waits, for a lock or in a statement kept open by `keptOpen`. Resolves to the outcome of the second.
 */
async function whileOpen(first: (tx: Tx) => Promise<unknown>, second: (tx: Tx) => Promise<unknown>): Promise<string> {
  const changed = Promise.withResolvers<void>()
  let ended = false
  const [open, late] = await Promise.all([
    tryInA(async (tx) => {
      try {
        await first(tx)
      } finally {
        changed.resolve()
      }
      while (!ended && !(await isHeld())) await sleep(10)
    }),
    changed.promise
      .then(() => tryInA(second))
      .finally(() => {
        ended = true
      }),
  ])
  expect(open).toBe('ok')
  return late
}

/** A new member of A, who has no bank account yet. */
async function newEmployee(): Promise<string> {
  const { id } = await insertPerson(superDb, 'Eve')
  await insertMember(superDb, A, id, ['employee'])
  return id
}

type AccountState = (typeof bankAccount.$inferSelect)['state']
type AccountChange = Partial<typeof bankAccount.$inferInsert>

const changeAccount = (tx: Tx, id: string, values: AccountChange) =>
  tx.update(bankAccount).set(values).where(eq(bankAccount.id, id))
const decision = (state: 'confirmed' | 'refused') => ({ state, decidedBy: dan.id, decidedAt: new Date() })

/** Keeps a statement open once its row was judged and written, until the other transaction is committed. */
const keptOpen = { waited: sql`pg_sleep(0.4)` }

/** A report of CHF 46.50 that was exported and waits to be paid, of a new person. */
async function toPay(): Promise<PaymentInput> {
  const personId = await newEmployee()
  const { id: reportId } = await seedReport(superDb, A, personId, { state: 'exported', expenses: [{}] })
  return { personId, reports: [{ reportId, amount: 4650 }] }
}

/**
 * Adds reports that were exported and hold nothing, and returns their ids. They did not go through the states before,
 * so they can be many and have any total, such as that of a reversal.
 */
async function insertExported(rows: readonly { ownerId: string; total: number }[]): Promise<string[]> {
  return superDb.transaction(async (tx) => {
    const first = await nextNumber(tx, A, 'report', rows.length)
    // No trigger judges these rows.
    await tx.execute(sql`set local session_replication_role = replica`)
    const inserted = await tx
      .insert(report)
      .values(
        rows.map((row, index) => ({
          ...row,
          companyId: A,
          number: first + index,
          title: 'Exported',
          state: 'exported' as const,
          currency: 'CHF',
        })),
      )
      .returning({ id: report.id })
    return inserted.map(({ id }) => id)
  })
}

/** Prepares a batch of A, paid from its account unless said. */
const prepare = (tx: Tx, payments: PaymentInput[], values: Partial<typeof paymentBatch.$inferInsert> = {}) =>
  writeBatch(tx, A, { accountId: companyAccount, createdBy: dan.id, ...values, payments })

// ---------------------------------------------------------------------------------------------------------------------
// Bank accounts
// ---------------------------------------------------------------------------------------------------------------------

describe('a bank account is decided on once', () => {
  /** An account of a new person. One that is replaced was confirmed before. */
  async function accountIn(state: AccountState): Promise<string> {
    const seeded = state === 'replaced' ? 'confirmed' : state
    const id = await seedBankAccount(superDb, A, await newEmployee(), { state: seeded })
    if (state === 'replaced') await inA((tx) => changeAccount(tx, id, { state }))
    return id
  }

  test('it is entered as pending', async () => {
    const add = async (values: AccountChange) => {
      const ownerId = await newEmployee()
      const account = { companyId: A, ownerId, enteredBy: ownerId, detailsEncrypted: 'sealed', ibanEnd: '7766' }
      return tryInA((tx) => tx.insert(bankAccount).values({ ...account, ...values }))
    }
    expect(await add(decision('confirmed'))).toBe('RB016')
    expect(await add(decision('refused'))).toBe('RB016')
    expect(await add({ state: 'replaced' })).toBe('RB016')
    expect(await add({})).toBe('ok')
  })

  test('it takes no other step than from pending to a decision, or to be replaced', async () => {
    const states: AccountState[] = ['pending', 'confirmed', 'refused', 'replaced']
    const allowed: string[] = []
    for (const from of states) {
      for (const to of states.filter((state) => state !== from)) {
        const id = await accountIn(from)
        const values =
          to === 'pending'
            ? { state: to, decidedBy: null, decidedAt: null }
            : from === 'pending' && to !== 'replaced'
              ? decision(to)
              : { state: to }
        const outcome = await tryInA((tx) => changeAccount(tx, id, values))
        if (outcome === 'ok') allowed.push(`${from} to ${to}`)
        else expect(outcome, `${from} to ${to}`).toBe('RB016')
      }
    }
    expect(allowed).toEqual([
      'pending to confirmed',
      'pending to refused',
      'pending to replaced',
      'confirmed to replaced',
    ])
  })

  test('who decided and when are kept', async () => {
    const changes = [
      { decidedBy: noa.id },
      { decidedAt: new Date('2026-01-01T00:00:00Z') },
      { decidedBy: null, decidedAt: null },
    ]
    for (const state of ['confirmed', 'refused', 'replaced'] as const) {
      const id = await accountIn(state)
      for (const values of changes) {
        expect(await tryInA((tx) => changeAccount(tx, id, values)), `${state}, ${Object.keys(values)}`).toBe('RB016')
      }
    }
    // Nor can it be lost or rewritten on the way.
    const confirmed = await accountIn('confirmed')
    for (const values of changes) {
      expect(await tryInA((tx) => changeAccount(tx, confirmed, { state: 'replaced', ...values }))).toBe('RB016')
    }
    expect(await tryInA((tx) => changeAccount(tx, confirmed, { state: 'replaced' }))).toBe('ok')
  })

  test('one that was replaced before any decision never looks as if it had one', async () => {
    const decided = { decidedBy: dan.id, decidedAt: new Date() }
    const id = await accountIn('pending')
    expect(await tryInA((tx) => changeAccount(tx, id, { state: 'replaced', ...decided }))).toBe('RB016')
    expect(await tryInA((tx) => changeAccount(tx, id, { state: 'replaced' }))).toBe('ok')
    expect(await tryInA((tx) => changeAccount(tx, id, decided))).toBe('RB016')
  })

  test('of two steps at the same moment, the second is judged on the first', async () => {
    const steps: [AccountChange, AccountChange][] = [
      [decision('confirmed'), decision('refused')],
      [decision('refused'), decision('confirmed')],
      [{ state: 'replaced' }, decision('confirmed')],
    ]
    for (const [first, second] of steps) {
      const id = await accountIn('pending')
      const late = await whileOpen(
        (tx) => changeAccount(tx, id, first),
        (tx) => changeAccount(tx, id, second),
      )
      expect(late).toBe('RB016')
      const [row] = await superDb.select().from(bankAccount).where(eq(bankAccount.id, id))
      expect(row?.state).toBe(first.state)
    }
    const id = await accountIn('pending')
    const late = await whileOpen(
      (tx) => changeAccount(tx, id, decision('confirmed')),
      (tx) => changeAccount(tx, id, { state: 'replaced' }),
    )
    expect(late).toBe('ok')
  })

  test('only a confirmed one is held, for as long as it is confirmed', async () => {
    const held = { heldAt: new Date() }
    for (const state of ['pending', 'refused', 'replaced'] as const) {
      const id = await accountIn(state)
      expect(await tryInA((tx) => changeAccount(tx, id, held)), state).toBe('RB016')
    }
    const id = await accountIn('confirmed')
    expect(await tryInA((tx) => changeAccount(tx, id, { state: 'replaced', ...held }))).toBe('RB016')
    expect(await tryInA((tx) => changeAccount(tx, id, held))).toBe('ok')
    // A newer account takes its place, and that it was held is kept.
    expect(await tryInA((tx) => changeAccount(tx, id, { state: 'replaced', heldAt: null }))).toBe('RB016')
    expect(await tryInA((tx) => changeAccount(tx, id, { state: 'replaced' }))).toBe('ok')
    expect(await tryInA((tx) => changeAccount(tx, id, { heldAt: null }))).toBe('RB016')
  })
})

describe('only an account that is confirmed at that moment pays or is paid', () => {
  test('one that is held neither is paid nor pays, until it is used again', async () => {
    const paid = await toPay()
    const accountId = await seedBankAccount(superDb, A, paid.personId)
    const payHer = (tx: Tx) => prepare(tx, [{ ...paid, accountId }])
    const hold = (id: string) => (tx: Tx) => changeAccount(tx, id, { heldAt: new Date() })
    const useAgain = (id: string) => (tx: Tx) => changeAccount(tx, id, { heldAt: null })
    // Also when it is held while the payment is being written.
    expect(await whileOpen(hold(accountId), payHer)).toBe('RB016')
    expect(await tryInA(payHer)).toBe('RB016')
    expect(await whileOpen(useAgain(accountId), payHer)).toBe('ok')

    const payNobody = (tx: Tx) => prepare(tx, [])
    expect(await whileOpen(hold(companyAccount), payNobody)).toBe('RB016')
    expect(await tryInA(payNobody)).toBe('RB016')
    expect(await whileOpen(useAgain(companyAccount), payNobody)).toBe('ok')
  })

  test('a payment goes to a confirmed account', async () => {
    for (const [state, outcome] of [
      ['pending', 'RB016'],
      ['refused', 'RB016'],
      ['replaced', 'RB016'],
      ['confirmed', 'ok'],
    ] as const) {
      const paid = await toPay()
      const accountId = await seedBankAccount(superDb, A, paid.personId, { state })
      expect(await tryInA((tx) => prepare(tx, [{ ...paid, accountId }])), state).toBe(outcome)
    }
  })

  test('a batch is paid from a confirmed account of the company', async () => {
    const from = (accountId: string) => tryInA((tx) => prepare(tx, [], { accountId }))
    for (const state of ['refused', 'replaced', 'pending'] as const) {
      expect(await from(await seedBankAccount(superDb, A, null, { state })), state).toBe('RB016')
    }
    // Leaves no pending account behind, since the company has one at a time.
    await superDb.update(bankAccount).set({ state: 'replaced' }).where(eq(bankAccount.state, 'pending'))
    expect(await from(await seedBankAccount(superDb, A, await newEmployee()))).toBe('RB016')
    expect(await from(randomUUID())).toBe('23503')
    expect(await from(companyAccount)).toBe('ok')
  })

  test('without an account of the company, a batch takes nobody who is paid to one', async () => {
    const without = { accountId: null }
    const paid = await toPay()
    const accountId = await seedBankAccount(superDb, A, paid.personId)
    expect(await tryInA((tx) => prepare(tx, [{ ...paid, accountId }], without))).toBe('RB016')
    expect(await tryInA((tx) => prepare(tx, [paid], without))).toBe('ok')
    // Nothing leaves the company when somebody owes as much as they get.
    const nothing = async (tx: Tx) => {
      const { id: batchId } = await prepare(tx, [], without)
      await tx.insert(payment).values({ companyId: A, batchId, personId: paid.personId, amount: 0 })
    }
    expect(await tryInA(nothing)).toBe('ok')
  })

  test('only who is paid to an account is in the list beside the file', async () => {
    const inList = async (given: { accountId?: string; byHand?: boolean }) => {
      const personId = await newEmployee()
      const accountId = given.accountId && (await seedBankAccount(superDb, A, personId))
      return tryInA(async (tx) => {
        const { id: batchId } = await prepare(tx, [], { fileKind: 'pain.001+csv' })
        await tx
          .insert(payment)
          .values({ companyId: A, batchId, personId, amount: 0, inList: true, ...given, accountId: accountId ?? null })
      })
    }
    expect(await inList({ accountId: 'own' })).toBe('ok')
    expect(await inList({ accountId: 'own', byHand: true })).toBe('23514')
    expect(await inList({})).toBe('23514')
  })

  test('an account that another transaction is changing is judged on what it becomes', async () => {
    const payTo = (accountId: string, paid: PaymentInput) => (tx: Tx) => prepare(tx, [{ ...paid, accountId }])
    const replaced = await toPay()
    const older = await seedBankAccount(superDb, A, replaced.personId)
    expect(await whileOpen((tx) => changeAccount(tx, older, { state: 'replaced' }), payTo(older, replaced))).toBe(
      'RB016',
    )
    const confirmed = await toPay()
    const newer = await seedBankAccount(superDb, A, confirmed.personId, { state: 'pending' })
    expect(await whileOpen((tx) => changeAccount(tx, newer, decision('confirmed')), payTo(newer, confirmed))).toBe('ok')

    // The other way round: the payment was prepared first, and the account is replaced afterwards.
    const paid = await toPay()
    const accountId = await seedBankAccount(superDb, A, paid.personId)
    expect(await whileOpen(payTo(accountId, paid), (tx) => changeAccount(tx, accountId, { state: 'replaced' }))).toBe(
      'ok',
    )
  })

  test('the account of the company is judged in the same way', async () => {
    const next = await seedBankAccount(superDb, A, null, { state: 'pending' })
    const change = async (tx: Tx) => {
      await changeAccount(tx, companyAccount, { state: 'replaced' })
      await changeAccount(tx, next, { ...decision('confirmed'), decidedBy: noa.id })
    }
    expect(await whileOpen(change, (tx) => prepare(tx, []))).toBe('RB016')
    companyAccount = next
    expect(await tryInA((tx) => prepare(tx, []))).toBe('ok')
  })

  test('an account that is not committed yet is refused, not left unjudged', async () => {
    const enter = (ownerId: string | null, id: string) => (tx: Tx) =>
      tx.insert(bankAccount).values({
        id,
        companyId: A,
        ownerId,
        enteredBy: ownerId ?? noa.id,
        detailsEncrypted: 'sealed',
        ibanEnd: '7766',
      })
    const personId = await newEmployee()
    const accountId = randomUUID()
    const { id: batchId } = await inA((tx) => prepare(tx, []))
    const late = await whileOpen(enter(personId, accountId), (tx) =>
      tx.insert(payment).values({ companyId: A, batchId, personId, accountId, amount: 0 }).returning(keptOpen),
    )
    expect(late).toBe('23503')

    const ofCompany = randomUUID()
    const [batch] = await superDb.select().from(paymentBatch).where(eq(paymentBatch.id, batchId))
    if (!batch) throw new Error('The batch is gone')
    const copy = { ...batch, id: randomUUID(), number: 1_000_000, accountId: ofCompany }
    expect(
      await whileOpen(enter(null, ofCompany), (tx) => tx.insert(paymentBatch).values(copy).returning(keptOpen)),
    ).toBe('23503')
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Reports and amounts
// ---------------------------------------------------------------------------------------------------------------------

describe('a report is paid once it was exported, for exactly what it comes to', () => {
  const tryPaying = (payments: PaymentInput[], values?: Partial<typeof paymentBatch.$inferInsert>) =>
    tryInA((tx) => prepare(tx, payments, values))

  test('in no other state', async () => {
    for (const state of ['draft', 'submitted', 'approved', 'reviewed', 'reimbursed', 'exported'] as const) {
      const personId = await newEmployee()
      const { id: reportId } = await seedReport(superDb, A, personId, { state, expenses: [{}] })
      const outcome = await tryPaying([{ personId, reports: [{ reportId, amount: 4650 }] }])
      expect(outcome, state).toBe(state === 'exported' ? 'ok' : 'RB016')
    }
  })

  test('for no other amount, and in no other currency', async () => {
    const paid = await toPay()
    const [{ reportId } = { reportId: '' }] = paid.reports
    for (const amount of [4649, 4651, 0, -4650]) {
      // Beside a report that brings the payment back above zero.
      const [other = ''] = await insertExported([{ ownerId: paid.personId, total: 10_000 }])
      const reports = [
        { reportId, amount },
        { reportId: other, amount: 10_000 },
      ]
      expect(await tryPaying([{ ...paid, reports }]), String(amount)).toBe('RB016')
    }
    expect(await tryPaying([paid], { currency: 'EUR' })).toBe('RB016')
    expect(await tryPaying([paid])).toBe('ok')
  })

  test('a payment is the sum of its reports, those that take money back included', async () => {
    const paid = await toPay()
    const [negative = '', beyond = ''] = await insertExported([
      { ownerId: paid.personId, total: -1650 },
      { ownerId: paid.personId, total: -10_000 },
    ])
    const reports = [...paid.reports, { reportId: negative, amount: -1650 }]
    for (const amount of [0, 2999, 3001, 4650]) {
      expect(await tryPaying([{ ...paid, reports, amount }]), String(amount)).toBe('RB016')
    }
    // A payment without any report comes to nothing.
    expect(await tryPaying([{ ...paid, reports: [], amount: 1 }])).toBe('RB016')
    expect(await tryPaying([{ ...paid, reports: [], amount: 0 }])).toBe('ok')
    expect(await tryPaying([{ ...paid, reports: [{ reportId: beyond, amount: -10_000 }] }])).toBe('23514')
    expect(await tryPaying([{ ...paid, reports, amount: 3000 }])).toBe('ok')
  })

  test('the sum is checked again for what comes after an early check', async () => {
    const paid = await toPay()
    const [more = '', nothing = ''] = await insertExported([
      { ownerId: paid.personId, total: 100 },
      { ownerId: paid.personId, total: 0 },
    ])
    const afterCheck = (mode: 'immediate' | 'deferred', reportId: string, amount: number) =>
      tryInA(async (tx) => {
        const { paymentIds } = await prepare(tx, [paid])
        await tx.execute(sql`set constraints all immediate`)
        await tx.execute(sql.raw(`set constraints all ${mode}`))
        const item = { companyId: A, paymentId: paymentIds[0] ?? '', personId: paid.personId, reportId, amount }
        await tx.insert(paymentItem).values(item)
      })
    for (const mode of ['immediate', 'deferred'] as const) expect(await afterCheck(mode, more, 100)).toBe('RB016')
    expect(await afterCheck('deferred', nothing, 0)).toBe('ok')
  })

  test('the sum cannot be hidden from the check by leaving the company before the commit', async () => {
    const paid = await toPay()
    const leaving = (company: string, amount: number) =>
      tryInA(async (tx) => {
        await prepare(tx, [{ ...paid, amount }])
        await tx.execute(sql`select set_config('app.company_id', ${company}, true)`)
      })
    // What the check cannot see comes to nothing, as this payment says it does.
    for (const company of [B, '']) expect(await leaving(company, 0)).toBe('RB016')
    expect(await leaving(A, 4650)).toBe('ok')
  })

  test('a report that another transaction is changing is judged on what it becomes', async () => {
    const move = (reportId: string, state: 'exported' | 'reimbursed') => (tx: Tx) =>
      tx.update(report).set({ state }).where(eq(report.id, reportId))
    const personId = await newEmployee()
    const { id: reportId } = await seedReport(superDb, A, personId, { state: 'reviewed', expenses: [{}] })
    const paid = { personId, reports: [{ reportId, amount: 4650 }] }
    expect(await whileOpen(move(reportId, 'exported'), (tx) => prepare(tx, [paid]))).toBe('ok')

    const reimbursed = await toPay()
    const [{ reportId: other } = { reportId: '' }] = reimbursed.reports
    expect(await whileOpen(move(other, 'reimbursed'), (tx) => prepare(tx, [reimbursed]))).toBe('RB016')
  })

  test('a report that is not committed yet is refused, not left unjudged', async () => {
    const personId = await newEmployee()
    const { paymentIds } = await inA((tx) => prepare(tx, [{ personId, reports: [] }]))
    const [reportId, paymentId] = [randomUUID(), paymentIds[0] ?? '']
    const late = await whileOpen(
      async (tx) => {
        const number = await nextNumber(tx, A, 'report')
        const draft = { id: reportId, companyId: A, ownerId: personId, number, title: 'Late', currency: 'CHF' }
        await tx.insert(report).values(draft)
      },
      (tx) =>
        tx.insert(paymentItem).values({ companyId: A, paymentId, reportId, personId, amount: 0 }).returning(keptOpen),
    )
    expect(late).toBe('23503')
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Batches
// ---------------------------------------------------------------------------------------------------------------------

type BatchChange = Partial<typeof paymentBatch.$inferInsert>

const changeBatch = (tx: Tx, id: string, values: BatchChange) =>
  tx.update(paymentBatch).set(values).where(eq(paymentBatch.id, id))
const closing = (state: 'reimbursed' | 'cancelled') => ({ state, closedBy: dan.id, closedAt: new Date() })
const download = () => ({ firstDownloadedAt: new Date(), downloadedBy: dan.id })

describe('nothing joins a batch that was closed, or whose file was downloaded', () => {
  const ways: [string, () => BatchChange][] = [
    ['reimbursed', () => closing('reimbursed')],
    ['cancelled', () => closing('cancelled')],
    ['downloaded', download],
  ]

  /** A batch with one payment, and what could join it without changing any sum: a payment, and a report. */
  async function openBatch() {
    const [first, personId] = [await toPay(), await newEmployee()]
    const [reportId = ''] = await insertExported([{ ownerId: first.personId, total: 0 }])
    const { id, paymentIds } = await inA((tx) => prepare(tx, [first]))
    const item = { companyId: A, paymentId: paymentIds[0] ?? '', personId: first.personId, reportId, amount: 0 }
    return {
      id,
      addPayment: (tx: Tx) => writePayments(tx, A, id, [{ personId, reports: [] }]),
      addReport: (tx: Tx) => tx.insert(paymentItem).values(item),
    }
  }

  test('while it is neither, both can', async () => {
    const { addPayment, addReport } = await openBatch()
    expect(await tryInA(addPayment)).toBe('ok')
    expect(await tryInA(addReport)).toBe('ok')
  })

  test.each(ways)('%s', async (_, change) => {
    const { id, addPayment, addReport } = await openBatch()
    await inA((tx) => changeBatch(tx, id, change()))
    expect(await tryInA(addPayment)).toBe('RB016')
    expect(await tryInA(addReport)).toBe('RB016')
  })

  test.each(ways)('%s by the same transaction, or by one that is not committed yet', async (_, change) => {
    for (const join of ['addPayment', 'addReport'] as const) {
      const batch = await openBatch()
      const both = tryInA(async (tx) => {
        await changeBatch(tx, batch.id, change())
        await batch[join](tx)
      })
      expect(await both, join).toBe('RB016')
      expect(await whileOpen((tx) => changeBatch(tx, batch.id, change()), batch[join]), join).toBe('RB016')
    }
  })

  test('nor one that is not committed yet', async () => {
    const id = randomUUID()
    const personId = await newEmployee()
    const late = await whileOpen(
      (tx) => prepare(tx, [], { id }),
      (tx) => tx.insert(payment).values({ companyId: A, batchId: id, personId, amount: 0 }).returning(keptOpen),
    )
    expect(late).toBe('23503')
  })

  test('a download waits for a payment that is being added', async () => {
    const { id, addPayment } = await openBatch()
    expect(await whileOpen(addPayment, (tx) => changeBatch(tx, id, download()))).toBe('ok')
  })
})

describe('a batch whose file was downloaded is cancelled only with a reason, and once the bank did not execute it', () => {
  const change = (id: string, values: BatchChange) => tryInA((tx) => changeBatch(tx, id, values))
  const stated = { cancelReason: 'The bank refused the file', notExecutedConfirmed: true }

  /** An empty batch, whose file was downloaded unless said. */
  async function batchToCancel(downloaded = true): Promise<string> {
    const { id } = await inA((tx) => prepare(tx, []))
    if (downloaded) await inA((tx) => changeBatch(tx, id, download()))
    return id
  }

  test('both are asked for, and kept with who said it and when', async () => {
    const id = await batchToCancel()
    const missing: BatchChange[] = [
      {},
      { cancelReason: stated.cancelReason },
      { notExecutedConfirmed: true },
      { ...stated, cancelReason: ' \n\t' },
      { ...stated, notExecutedConfirmed: false },
    ]
    for (const values of missing) {
      expect(await change(id, { ...closing('cancelled'), ...values }), JSON.stringify(values)).toBe('RB016')
    }
    expect(await change(id, { ...closing('cancelled'), ...stated })).toBe('ok')
    const [row] = await superDb.select().from(paymentBatch).where(eq(paymentBatch.id, id))
    expect(row).toMatchObject({ ...stated, state: 'cancelled', closedBy: dan.id, closedAt: expect.any(Date) })

    const rewritten: BatchChange[] = [
      { cancelReason: 'Another reason' },
      { cancelReason: null },
      { notExecutedConfirmed: false },
      { closedBy: noa.id },
      { closedAt: new Date('2026-01-01T00:00:00Z') },
    ]
    for (const values of rewritten) expect(await change(id, values), JSON.stringify(values)).toBe('RB016')
  })

  test('a batch that was never downloaded needs neither', async () => {
    expect(await change(await batchToCancel(false), closing('cancelled'))).toBe('ok')
  })

  test('a batch is not downloaded for the first time and cancelled in one change', async () => {
    const id = await batchToCancel(false)
    expect(await change(id, { ...download(), ...closing('cancelled') })).toBe('RB016')
    expect(await change(id, { ...download(), ...closing('cancelled'), ...stated })).toBe('RB016')
  })

  test('only a cancelled batch says that the bank did not execute it', async () => {
    const id = await batchToCancel()
    expect(await change(id, { notExecutedConfirmed: true })).toBe('23514')
    expect(await change(id, { ...closing('reimbursed'), notExecutedConfirmed: true })).toBe('23514')
    expect(await change(id, closing('reimbursed'))).toBe('ok')
  })

  test('the file of a cancelled batch no longer leaves for the first time', async () => {
    const [cancelled, reimbursed] = [await batchToCancel(false), await batchToCancel(false)]
    await inA((tx) => changeBatch(tx, cancelled, { ...closing('cancelled'), ...stated }))
    expect(await change(cancelled, download())).toBe('RB016')
    await inA((tx) => changeBatch(tx, reimbursed, closing('reimbursed')))
    expect(await change(reimbursed, download())).toBe('ok')
  })

  test('a download and a cancellation that cross are judged one on the other', async () => {
    const cancelling = (id: string, values: BatchChange) => (tx: Tx) =>
      changeBatch(tx, id, { ...closing('cancelled'), ...values })
    const downloading = (id: string) => (tx: Tx) => changeBatch(tx, id, download())

    const first = await batchToCancel(false)
    expect(await whileOpen(downloading(first), cancelling(first, {}))).toBe('RB016')
    const second = await batchToCancel(false)
    expect(await whileOpen(downloading(second), cancelling(second, stated))).toBe('ok')
    for (const values of [{}, stated]) {
      const id = await batchToCancel(false)
      expect(await whileOpen(cancelling(id, values), downloading(id))).toBe('RB016')
    }
    for (let round = 0; round < 20; round++) {
      const id = await batchToCancel(false)
      const outcomes = await Promise.all([tryInA(cancelling(id, {})), tryInA(downloading(id))])
      expect(outcomes.sort()).toEqual(['RB016', 'ok'])
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// All of them
// ---------------------------------------------------------------------------------------------------------------------

test('putting the checks off to the commit does not put a guard off', async () => {
  const { personId, reports } = await toPay()
  const [{ reportId } = { reportId: '' }] = reports
  const pending = await seedBankAccount(superDb, A, personId, { state: 'pending' })
  const { id: downloaded } = await inA((tx) => prepare(tx, []))
  await inA((tx) => changeBatch(tx, downloaded, download()))
  const refused: ((tx: Tx) => Promise<unknown>)[] = [
    (tx) => prepare(tx, [], { accountId: pending }),
    (tx) => prepare(tx, [{ personId, accountId: pending, reports: [] }]),
    (tx) => prepare(tx, [{ personId, reports: [{ reportId, amount: 1 }] }]),
    (tx) => writePayments(tx, A, downloaded, [{ personId, reports: [] }]),
    (tx) => changeBatch(tx, downloaded, closing('cancelled')),
    (tx) => changeAccount(tx, companyAccount, { state: 'refused' }),
  ]
  await inA(async (tx) => {
    await tx.execute(sql`set constraints all deferred`)
    // Each is refused at once, in a savepoint of its own.
    for (const [index, change] of refused.entries()) {
      expect(await outcomeOf(tx.transaction(change)), String(index)).toBe('RB016')
    }
  })
})

describe('500 reports are prepared, downloaded and closed in less than a second each', () => {
  const COUNT = 500

  /** New members of A, each with a confirmed account. */
  async function insertPayees(count: number): Promise<{ personId: string; accountId: string }[]> {
    const people = Array.from({ length: count }, () => ({ personId: randomUUID(), accountId: randomUUID() }))
    await superDb.transaction(async (tx) => {
      await tx.insert(authUser).values(
        people.map(({ personId: id }) => {
          const email = `${id}@acme.test`
          return { id, name: 'Eve', email, emailNormalized: email, emailVerifiedAt: new Date() }
        }),
      )
      await tx.insert(membership).values(
        people.map(({ personId: userId }) => ({
          companyId: A,
          userId,
          roles: ['employee' as const],
          origin: 'invitation' as const,
        })),
      )
      await tx.insert(bankAccount).values(
        people.map(({ personId, accountId: id }) => ({
          id,
          companyId: A,
          ownerId: personId,
          enteredBy: personId,
          detailsEncrypted: 'sealed',
          ibanEnd: '7766',
        })),
      )
      const ids = people.map(({ accountId }) => accountId)
      await tx.update(bankAccount).set(decision('confirmed')).where(inArray(bankAccount.id, ids))
    })
    return people
  }

  test.each([
    ['of as many people', COUNT],
    ['of one person', 1],
  ])('%s', async (_, count) => {
    const people = await insertPayees(count)
    const rows = Array.from({ length: COUNT }, (_, index) => ({
      ownerId: people[index % count]?.personId ?? '',
      total: 4650,
    }))
    const reportIds = await insertExported(rows)
    const payments = people.map((person, place) => ({
      ...person,
      reports: reportIds.filter((_, index) => index % count === place).map((reportId) => ({ reportId, amount: 4650 })),
    }))
    const timed = async <T>(step: string, change: (tx: Tx) => Promise<T>): Promise<T> => {
      const start = performance.now()
      const result = await inA(change)
      const elapsed = performance.now() - start
      expect(elapsed, step).toBeLessThan(1000)
      return result
    }

    const first = await timed('prepared', (tx) => prepare(tx, payments))
    await timed('downloaded', (tx) => changeBatch(tx, first.id, download()))
    await timed('cancelled', async (tx) => {
      const stated = { cancelReason: 'The bank refused the file', notExecutedConfirmed: true }
      await changeBatch(tx, first.id, { ...closing('cancelled'), ...stated })
      await tx.update(paymentItem).set({ releasedAt: new Date() }).where(inArray(paymentItem.reportId, reportIds))
    })
    const second = await timed('prepared again', (tx) => prepare(tx, payments))
    await timed('reimbursed', async (tx) => {
      await tx.update(report).set({ state: 'reimbursed' }).where(inArray(report.id, reportIds))
      await changeBatch(tx, second.id, closing('reimbursed'))
    })
  })
})
