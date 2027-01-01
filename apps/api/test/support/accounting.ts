import { createHash, randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { accountEnd, type NationalAccount } from '@reimbear/payments'
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm'
import { canonicalJson } from '../../src/audit/canonical-json.ts'
import { companyKey, encryptSecret } from '../../src/crypto/secrets.ts'
import {
  accountingExport,
  bankAccount,
  companyLook,
  exportItem,
  payment,
  paymentBatch,
  paymentItem,
} from '../../src/db/accounting-schema.ts'
import { membership } from '../../src/db/auth-schema.ts'
import type { Db, Tx } from '../../src/db/client.ts'
import { nextNumber } from '../../src/db/counters.ts'
import { expense, report } from '../../src/db/expense-schema.ts'
import { sealBytes } from '../../src/files/cipher.ts'
import { key as masterKey } from '../valid-env.ts'
import { insertMember, insertPerson } from './identity-rows.ts'

// Rows of the accounting, the payments and the look for tests, written without the product. Each function takes a
// handle made from `superuserUrl`. What is encrypted is under the key of the company, made from the master key of
// ../valid-env.ts, so that a server started with those settings can read it.

export const sha256Of = (value: unknown): Buffer => createHash('sha256').update(canonicalJson(value), 'utf8').digest()

/** An accountant of the company who is none of these people, added only if there is none. */
export async function accountantBeside(superDb: Db, companyId: string, others: readonly string[]): Promise<string> {
  const role: Role = 'accountant'
  const [found] = await superDb
    .select({ id: membership.userId })
    .from(membership)
    .where(
      and(
        eq(membership.companyId, companyId),
        sql`${role} = any (${membership.roles}) and ${membership.removedAt} is null`,
        others.length > 0 ? notInArray(membership.userId, [...others]) : undefined,
      ),
    )
    .orderBy(membership.createdAt)
    .limit(1)
  if (found) return found.id
  const { id } = await insertPerson(superDb, 'Noa')
  await insertMember(superDb, companyId, id, [role])
  return id
}

/** The account of the examples in the Swiss Payment Standards 2026, chapter 5. */
const DETAILS = {
  name: 'Peter Haller',
  iban: 'CH7280005000088877766',
  address: { street: 'Rosenauweg', buildingNumber: '4', postCode: '8036', town: 'Zurich', country: 'CH' },
}

export type BankAccountInput = Partial<Omit<typeof bankAccount.$inferInsert, 'companyId' | 'ownerId'>> & {
  details?: Partial<typeof DETAILS>
  /** In place of an IBAN. */
  national?: NationalAccount
}

/**
 * Adds a bank account, and returns its id. `ownerId` is null for the account of the company. It is confirmed by an
 * accountant who neither owns nor entered it, unless said. It starts as pending like every account, so there can be no
 * other pending one, and one seeded as replaced was never confirmed.
 */
export async function seedBankAccount(
  superDb: Db,
  companyId: string,
  ownerId: string | null,
  input: BankAccountInput = {},
): Promise<string> {
  const { details: changes, national, state = 'confirmed', decidedBy, decidedAt, heldAt, ...columns } = input
  const id = columns.id ?? randomUUID()
  const { iban, ...holder } = { ...DETAILS, ...changes }
  const details = { ...holder, ...(national === undefined ? { iban } : { national }) }
  const enteredBy = columns.enteredBy ?? ownerId ?? (await accountantBeside(superDb, companyId, []))
  const involved = ownerId === null ? [enteredBy] : [ownerId, enteredBy]
  const decision =
    state === 'confirmed' || state === 'refused'
      ? {
          decidedBy: decidedBy ?? (await accountantBeside(superDb, companyId, involved)),
          decidedAt: decidedAt ?? new Date(),
        }
      : {}
  await superDb.transaction(async (tx) => {
    const key = await companyKey(tx, masterKey, companyId)
    await tx.insert(bankAccount).values({
      detailsEncrypted: encryptSecret(key, JSON.stringify(details), `bank_account:${id}`),
      ibanEnd: accountEnd(details),
      ...columns,
      id,
      companyId,
      ownerId,
      enteredBy,
    })
    if (state !== 'pending') {
      await tx
        .update(bankAccount)
        .set({ state, ...decision })
        .where(eq(bankAccount.id, id))
      if (heldAt) await tx.update(bankAccount).set({ heldAt }).where(eq(bankAccount.id, id))
    }
  })
  return id
}

export type SeededExport = { id: string; number: number; firstEntry: number; lastEntry: number }

/**
 * Exports reports: each of their expenses gets an entry number, and a report that was reviewed moves on. The entries
 * themselves are an empty list.
 */
export async function seedExport(
  superDb: Db,
  companyId: string,
  reportIds: readonly string[],
  input: { id?: string; createdBy?: string } = {},
): Promise<SeededExport> {
  const id = input.id ?? randomUUID()
  const createdBy = input.createdBy ?? (await accountantBeside(superDb, companyId, []))
  return superDb.transaction(async (tx) => {
    const inReports = and(eq(report.companyId, companyId), inArray(report.id, [...reportIds]))
    const reports = await tx.select().from(report).where(inReports)
    const expenses = await tx
      .select({ id: expense.id })
      .from(expense)
      .where(and(eq(expense.companyId, companyId), inArray(expense.reportId, [...reportIds])))
      .orderBy(expense.createdAt, expense.id)
    const firstEntry = await nextNumber(tx, companyId, 'entry', expenses.length)
    const lastEntry = firstEntry + expenses.length - 1
    const number = await nextNumber(tx, companyId, 'export')
    const key = await companyKey(tx, masterKey, companyId)
    await tx.insert(accountingExport).values({
      id,
      companyId,
      number,
      entriesEncrypted: sealBytes(key, Buffer.from('[]'), `export:${id}`),
      entryCount: expenses.length,
      firstEntry,
      lastEntry,
      total: reports.reduce((sum, { total }) => sum + (total ?? 0), 0),
      bodySha256: sha256Of({ reportIds }),
      createdBy,
    })
    await tx.insert(exportItem).values(
      expenses.map((row, index) => ({
        companyId,
        expenseId: row.id,
        exportId: id,
        entryNumber: firstEntry + index,
      })),
    )
    await tx
      .update(report)
      .set({ state: 'exported', exportedAt: new Date() })
      .where(and(inReports, eq(report.state, 'reviewed')))
    return { id, number, firstEntry, lastEntry }
  })
}

export type PaymentInput = {
  personId: string
  /** Paid by hand unless there is one. */
  accountId?: string
  /** What the reports come to, unless said. */
  amount?: number
  reports: readonly { reportId: string; amount: number }[]
}

/** Adds payments with their reports to a batch, and returns their ids. */
export async function writePayments(
  tx: Tx,
  companyId: string,
  batchId: string,
  payments: readonly PaymentInput[],
): Promise<string[]> {
  const rows = payments.map(({ personId, accountId, amount, reports }) => ({
    id: randomUUID(),
    companyId,
    batchId,
    personId,
    accountId,
    amount: amount ?? reports.reduce((sum, paid) => sum + paid.amount, 0),
    byHand: accountId === undefined,
  }))
  const items = rows.flatMap(({ id, personId }, index) =>
    (payments[index]?.reports ?? []).map((paid) => ({ ...paid, companyId, paymentId: id, personId })),
  )
  if (rows.length > 0) await tx.insert(payment).values(rows)
  if (items.length > 0) await tx.insert(paymentItem).values(items)
  return rows.map(({ id }) => id)
}

type BatchInput = Pick<typeof paymentBatch.$inferInsert, 'accountId' | 'createdBy'> &
  Partial<Omit<typeof paymentBatch.$inferInsert, 'companyId'>> & { payments: readonly PaymentInput[] }

/** Adds a batch with its payments, as the product does: in one transaction. Its file is not a real one. */
export async function writeBatch(
  tx: Tx,
  companyId: string,
  input: BatchInput,
): Promise<{ id: string; paymentIds: string[] }> {
  const { payments, ...columns } = input
  const id = columns.id ?? randomUUID()
  await tx.insert(paymentBatch).values({
    number: await nextNumber(tx, companyId, 'batch'),
    currency: 'CHF',
    executeOn: '2026-12-28',
    fileKind: 'pain.001',
    fileEncrypted: Buffer.from('sealed'),
    fileSha256: sha256Of('file'),
    bodySha256: sha256Of('body'),
    ...columns,
    id,
    companyId,
  })
  return { id, paymentIds: await writePayments(tx, companyId, id, payments) }
}

const LOOK = {
  name: 'Acme',
  primary: '#1d4ed8',
  accent: '#0f766e',
  welcome: 'Welcome to the expenses of Acme',
  footer: 'Acme Ltd, Geneva',
  showBear: false,
}

/** Gives a company a look, which is published as it was drafted unless said. A second call replaces the first. */
export async function seedLook(
  superDb: Db,
  companyId: string,
  input: Partial<Omit<typeof companyLook.$inferInsert, 'companyId'>> = {},
): Promise<void> {
  const draft = input.draft === undefined ? LOOK : input.draft
  const published = input.published === undefined ? draft : input.published
  const publication =
    published === null
      ? {}
      : { publishedAt: new Date(), publishedBy: await accountantBeside(superDb, companyId, []), version: 1 }
  const values = { ...publication, ...input, draft, published }
  await superDb
    .insert(companyLook)
    .values({ companyId, ...values })
    .onConflictDoUpdate({ target: companyLook.companyId, set: values })
}
