import { randomUUID } from 'node:crypto'
import type { Currency } from '@reimbear/core'
import {
  accountProblem,
  type BatchProblemCode,
  buildPain001,
  buildPaymentList,
  InvalidBatch,
  type PaymentBatch,
} from '@reimbear/payments'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { bankAccount } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import type { ReportRow } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { type AccountDetails, confirmedAccount } from '../people/bank-accounts.ts'

/** Why someone cannot be paid: one of our codes, or one of the payment file. Without a person, it is the batch. */
export type Problem = { userId: string | null; code: string }

type PersonProblem =
  | 'NO_ACCOUNT'
  | 'ACCOUNT_NOT_CONFIRMED'
  | 'ACCOUNT_HELD'
  | 'NOT_PAYABLE_IN_FILE'
  | 'PAYMENT_NEGATIVE'
  | Extract<BatchProblemCode, 'other-currency'>

/**
 * Where the money of a person goes, or that of the company comes from. `details` is there while it is confirmed, and
 * not held because a newer one was refused.
 */
export type Account = {
  state: 'confirmed' | 'pending' | 'held' | 'none'
  ibanEnd: string | null
  details: ({ id: string } & AccountDetails) | null
}

/** What one person gets, for all their reports in the batch. */
export type PlannedPayment = {
  id: string
  personId: string
  amount: number
  byHand: boolean
  account: Account
  reports: ReportRow[]
}

type BatchHeader = Pick<PaymentBatch, 'id' | 'createdAt' | 'executeOn'> & { currency: Currency }

/** The two currencies whose banks share a format. The others get a list for a spreadsheet. */
const FILE_KINDS: Partial<Record<Currency, 'pain.001'>> = { CHF: 'pain.001', EUR: 'pain.001' }

export const fileKindOf = (currency: Currency) => FILE_KINDS[currency] ?? 'csv'

export const NO_ACCOUNT: Account = { state: 'none', ibanEnd: null, details: null }

/**
 * Groups reports by their owner: nobody else says who is paid. Each person gets one payment, in the order of their ids,
 * for the sum of their reports, from which the reversals are taken.
 */
export function planPayments(
  reports: readonly ReportRow[],
  accounts: ReadonlyMap<string | null, Account>,
  byHand: ReadonlySet<string> = new Set(),
): PlannedPayment[] {
  const owners = new Map<string, ReportRow[]>()
  for (const report of [...reports].sort((a, b) => a.number - b.number)) {
    owners.set(report.ownerId, [...(owners.get(report.ownerId) ?? []), report])
  }
  return [...owners.keys()].sort().map((personId) => {
    const own = owners.get(personId) ?? []
    return {
      id: randomUUID(),
      personId,
      amount: own.reduce((sum, report) => sum + amountOf(report), 0),
      byHand: byHand.has(personId),
      account: accounts.get(personId) ?? NO_ACCOUNT,
      reports: own,
    }
  })
}

/** What a report adds to a payment. It is negative for what is owed back. */
export function amountOf({ total }: ReportRow): number {
  if (total === null) throw new Error('A report that was exported has no total')
  return total
}

/**
 * Whether a person is paid only together with this report: a reversal, or one that comes to less than nothing because a
 * trip in it takes back what its year was paid too much.
 */
export const isOwedBack = ({ reversesId, total }: Pick<ReportRow, 'reversesId' | 'total'>): boolean =>
  reversesId !== null || (total ?? 0) < 0

/** Whether the bank is asked to pay it. A sum of zero is settled without a transfer. */
export const isTransfer = ({ amount, byHand }: { amount: number; byHand: boolean }): boolean => amount > 0 && !byHand

/**
 * Writes the file of a batch and finds everything that stands in its way. The file holds the transfers of `payments`
 * and nothing else. It is null when there is none, or a problem.
 */
export function writeFile(
  header: BatchHeader,
  payer: Account,
  payments: readonly PlannedPayment[],
): { file: Buffer | null; problems: Problem[] } {
  const problems: Problem[] = []
  const transfers: PaymentBatch['payments'][number][] = []
  for (const payment of payments) {
    const { id, personId, amount, account, reports } = payment
    const code = problemOf(payment, header.currency)
    if (code !== null) problems.push({ userId: personId, code })
    else if (isTransfer(payment) && account.details !== null) {
      const { iban, name, address } = account.details
      transfers.push({
        id,
        creditor: { iban, name, address },
        amount,
        currency: header.currency,
        text: numbersOf(reports, TEXT_LENGTH),
      })
    }
  }
  if (payer.details === null)
    return { file: null, problems: [{ userId: null, code: payerProblem(payer) }, ...problems] }
  if (transfers.length === 0) return { file: null, problems }

  const build = fileKindOf(header.currency) === 'pain.001' ? buildPain001 : buildPaymentList
  const { iban, name, address } = payer.details
  const debtor = { iban, name, address }
  try {
    const file = Buffer.from(build({ ...header, debtor, payments: transfers }), 'utf8')
    return { file: problems.length === 0 ? file : null, problems }
  } catch (error) {
    if (!(error instanceof InvalidBatch)) throw error
    const personOf = new Map(payments.map(({ id, personId }) => [id, personId]))
    const found = error.problems.map(({ paymentId, code }) => ({
      userId: paymentId === null ? null : (personOf.get(paymentId) ?? null),
      code,
    }))
    return { file: null, problems: [...problems, ...found] }
  }
}

/** Why the company cannot pay from its account, which is not in use. One that waits was never confirmed. */
export const payerProblem = ({ state }: Account) =>
  state === 'held' ? 'COMPANY_ACCOUNT_HELD' : 'COMPANY_ACCOUNT_MISSING'

/** Why a person cannot be paid as planned, before the file has its say. */
function problemOf(payment: PlannedPayment, currency: Currency): PersonProblem | null {
  // The database refuses it too, also for whoever is paid another way.
  if (payment.reports.some((report) => report.currency !== currency)) return 'other-currency'
  if (payment.amount < 0) return 'PAYMENT_NEGATIVE'
  if (!isTransfer(payment)) return null
  const { state, details } = payment.account
  if (state === 'none') return 'NO_ACCOUNT'
  if (state === 'held') return 'ACCOUNT_HELD'
  if (details === null) return 'ACCOUNT_NOT_CONFIRMED'
  return accountProblem(details.iban, currency) === null ? null : 'NOT_PAYABLE_IN_FILE'
}

/** What both standards take. Their files would cut a longer text, and with it the last number. */
const TEXT_LENGTH = 140
const AND_MORE = ', ...'

/**
 * The numbers of the reports, as many as there is room for: what the person reads on their statement, and in the email
 * that tells them about the payment.
 */
export function numbersOf(reports: readonly { number: number }[], room: number): string {
  const numbers = reports.map(({ number }) => String(number))
  const whole = numbers.join(', ')
  if (whole.length <= room) return whole
  let text = ''
  for (const number of numbers) {
    const longer = text === '' ? number : `${text}, ${number}`
    if (longer.length + AND_MORE.length > room) break
    text = longer
  }
  return text + AND_MORE
}

/** The accounts of these people, and of the company, whose key is null. Whoever has none is left out. */
export async function readAccounts(
  tx: Tx,
  deps: Deps,
  companyId: string,
  people: readonly string[],
): Promise<Map<string | null, Account>> {
  const rows = await tx
    .select({
      ownerId: bankAccount.ownerId,
      state: bankAccount.state,
      ibanEnd: bankAccount.ibanEnd,
      heldAt: bankAccount.heldAt,
    })
    .from(bankAccount)
    .where(
      and(
        eq(bankAccount.companyId, companyId),
        inArray(bankAccount.state, ['confirmed', 'pending']),
        or(isNull(bankAccount.ownerId), inArray(bankAccount.ownerId, [...people])),
      ),
    )
  const accounts = new Map<string | null, Account>()
  for (const { ownerId, ibanEnd } of rows.filter(({ state }) => state === 'pending')) {
    accounts.set(ownerId, { state: 'pending', ibanEnd, details: null })
  }
  for (const { ownerId, ibanEnd, heldAt } of rows) {
    // An older account is not paid while a newer one waits.
    if (accounts.has(ownerId)) continue
    if (heldAt !== null) {
      accounts.set(ownerId, { state: 'held', ibanEnd, details: null })
      continue
    }
    const details = await confirmedAccount(tx, deps, companyId, ownerId)
    // One can have been entered since the first query.
    accounts.set(ownerId, details ? { state: 'confirmed', ibanEnd, details } : { ...NO_ACCOUNT, state: 'pending' })
  }
  return accounts
}

/**
 * The same, with accounts that stay confirmed until the transaction ends: replacing or holding one waits. The locks are
 * taken on what was read, and it is read again if a decision came in between. A decision locks the new account and then
 * the older one: this never waits for a new one, so the two never wait for each other.
 */
export async function holdAccounts(
  tx: Tx,
  deps: Deps,
  companyId: string,
  people: readonly string[],
): Promise<Map<string | null, Account>> {
  for (;;) {
    const accounts = await readAccounts(tx, deps, companyId, people)
    const ids = [...accounts.values()].flatMap(({ details }) => (details ? [details.id] : []))
    const held = await tx
      .select({ id: bankAccount.id })
      .from(bankAccount)
      .where(
        and(
          eq(bankAccount.companyId, companyId),
          inArray(bankAccount.id, ids),
          eq(bankAccount.state, 'confirmed'),
          isNull(bankAccount.heldAt),
        ),
      )
      .orderBy(bankAccount.id)
      .for('share')
    if (held.length === ids.length) return accounts
  }
}
