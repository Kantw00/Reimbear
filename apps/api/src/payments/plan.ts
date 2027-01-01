import { randomUUID } from 'node:crypto'
import {
  accountProblem,
  type BatchProblemCode,
  buildPain001,
  buildPaymentList,
  hasApostrophes,
  hasBankFile,
  InvalidBatch,
  isReached,
  type ListBatch,
  type PaymentBatch,
} from '@reimbear/payments'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { bankAccount, type PaymentBatchRow } from '../db/accounting-schema.ts'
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

type BatchHeader = Pick<PaymentBatch, 'id' | 'createdAt' | 'executeOn'> & { currency: string }

/** Where the company is, and what its banks take follows from it. */
export type Payer = { country: string; account: Account }

/** How a person is paid from the account of the company: by the file for the bank, or from a list to type from. */
export type Way = 'file' | 'list'

/**
 * Whether a company can give its bank a file, as far as we know. Without an account yet, its country and its currency
 * tell. A file cannot name an account of the company that has no IBAN, or that its scheme does not reach.
 */
export const canUseFile = ({ country, account: { details } }: Payer, currency: string): boolean =>
  hasBankFile({ country, currency }) && (details === null || isReached(details, currency))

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

export type WrittenBatch = {
  /** What the payments need, whether or not there is a problem. */
  kind: PaymentBatchRow['fileKind']
  /** Each transfer by the id of its payment, and how it is paid. */
  ways: ReadonlyMap<string, Way>
  /** The file for the bank and the list. Each is null without a payment of its own, and both when there is a problem. */
  file: Buffer | null
  list: Buffer | null
  /** Whether numbers in the list have an apostrophe in front. */
  hasApostrophes: boolean
  problems: Problem[]
}

/**
 * Writes the files of a batch and finds everything that stands in its way. They hold the transfers of `payments` and
 * nothing else: those that the scheme reaches are in the file for the bank, and the others are in the list.
 */
export function writeFiles(header: BatchHeader, payer: Payer, payments: readonly PlannedPayment[]): WrittenBatch {
  const { currency } = header
  const problems: Problem[] = []
  const ways = new Map<string, Way>()
  const transfers: Record<Way, ListBatch['payments'][number][]> = { file: [], list: [] }
  const hasFile = canUseFile(payer, currency)
  for (const payment of payments) {
    const { id, personId, amount, account, reports } = payment
    const { details } = account
    const code = problemOf(payment, currency)
    if (code !== null) problems.push({ userId: personId, code })
    if (!isTransfer(payment) || details === null) continue
    const way = hasFile && isReached(details, currency) ? 'file' : 'list'
    ways.set(id, way)
    if (code !== null) continue
    const { id: _, ...creditor } = details
    transfers[way].push({ id, creditor, amount, currency, text: numbersOf(reports, TEXT_LENGTH) })
  }
  const used = new Set(ways.values())
  const kind = used.size === 2 ? 'pain.001+csv' : used.has('list') || !hasFile ? 'csv' : 'pain.001'
  const nothing = { kind, ways, file: null, list: null, hasApostrophes: false } as const
  const payerDetails = payer.account.details
  if (payerDetails === null) {
    // Whoever is paid another way needs no account of the company.
    const needsOne = payments.some(isTransfer)
    return {
      ...nothing,
      problems: [...(needsOne ? [{ userId: null, code: payerProblem(payer.account) }] : []), ...problems],
    }
  }

  const { id: _, ...debtor } = payerDetails
  const personOf = new Map(payments.map(({ id, personId }) => [id, personId]))
  const written = (way: Way, build: () => string): Buffer | null => {
    if (transfers[way].length === 0) return null
    try {
      return Buffer.from(build(), 'utf8')
    } catch (error) {
      if (!(error instanceof InvalidBatch)) throw error
      for (const { paymentId, code } of error.problems) {
        const userId = paymentId === null ? null : (personOf.get(paymentId) ?? null)
        // Both files name the company.
        if (!problems.some((known) => known.userId === userId && known.code === code)) problems.push({ userId, code })
      }
      return null
    }
  }
  const file = written('file', () => buildPain001({ ...header, debtor, payments: transfers.file } as PaymentBatch))
  const listed: ListBatch = { ...header, debtor, payments: transfers.list }
  const list = written('list', () => buildPaymentList(listed))
  if (problems.length > 0) return { ...nothing, problems }
  return { kind, ways, file, list, hasApostrophes: list !== null && hasApostrophes(listed), problems }
}

/** Why the company cannot pay from its account, which is not in use. One that waits was never confirmed. */
export const payerProblem = ({ state }: Account) =>
  state === 'held' ? 'COMPANY_ACCOUNT_HELD' : 'COMPANY_ACCOUNT_MISSING'

/** Why a person cannot be paid as planned, before the file has its say. */
function problemOf(payment: PlannedPayment, currency: string): PersonProblem | null {
  // The database refuses it too, also for whoever is paid another way.
  if (payment.reports.some((report) => report.currency !== currency)) return 'other-currency'
  if (payment.amount < 0) return 'PAYMENT_NEGATIVE'
  if (!isTransfer(payment)) return null
  const { state, details } = payment.account
  if (state === 'none') return 'NO_ACCOUNT'
  if (state === 'held') return 'ACCOUNT_HELD'
  if (details === null) return 'ACCOUNT_NOT_CONFIRMED'
  // What no file reaches is in the list. An IBAN that is wrong, or that takes an invoice only, is in neither.
  const problem = details.iban === undefined ? null : accountProblem(details.iban, currency)
  return problem === 'invalid' || problem === 'qr-iban' ? 'NOT_PAYABLE_IN_FILE' : null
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
