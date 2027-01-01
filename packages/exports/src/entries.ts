import { isCurrencyCode } from '@reimbear/core'
import { requireDate } from './values.ts'

/**
 * An expense after its review. The amounts of the lines are in the currency of the company, in its smallest unit; those
 * of a credit note are negative. The rates are in hundredths of a percent. `original` is the gross amount in the
 * currency of the receipt when that is another one.
 */
export type ReviewedExpense = {
  id: string
  reportId: string
  /** The date of the receipt. */
  date: string
  reviewedOn: string
  employee: { id: string; name: string; account: string }
  text: string
  receiptRef: string | null
  lines: readonly {
    account: string
    accountName: string
    /** Null where none is known, as for taxes that are kept as printed. */
    vatRate: number | null
    net: number
    vat: number
    /** Null when the VAT cannot be recovered: it is then part of the expense. */
    vatAccount: string | null
    vatAccountName: string | null
    project: string | null
  }[]
  original: { amount: number; currency: string } | null
}

export type EntryOptions = {
  journal: string
  journalName: string
  firstNumber: number
  employeesAccountName: string
  /** The currency of the company. The files need it to place the decimals of the amounts. */
  currency: string
}

/** One line of an entry. Either `debit` or `credit` is zero, and neither is ever negative. */
export type EntryLine = {
  kind: 'expense' | 'vat' | 'employee'
  account: string
  accountName: string
  debit: number
  credit: number
  vatRate: number | null
  project: string | null
  /** Only on the employee's line. Positive at the debit and negative at the credit. */
  original: { amount: number; currency: string } | null
}

/**
 * A double entry: the sum of the debits of its lines is the sum of their credits. It is plain JSON, with `null` where
 * nothing is known, because entries are stored on the day of the export and their files are written later.
 */
export type Entry = {
  number: number
  journal: string
  journalName: string
  /** The accounting date, which is the day of the review. */
  date: string
  receiptDate: string
  receiptRef: string | null
  text: string
  expenseId: string
  reportId: string
  employee: { id: string; name: string }
  currency: string
  lines: readonly EntryLine[]
}

/**
 * Turns each reviewed expense into one balanced entry. The entries come in the order of their review, because French
 * law wants numbers that grow with time without a gap; expenses reviewed on the same day keep their order.
 */
export function entriesOf(expenses: readonly ReviewedExpense[], options: EntryOptions): Entry[] {
  if (!Number.isSafeInteger(options.firstNumber) || options.firstNumber < 1) {
    throw new RangeError(`The first number of the entries is a whole number from 1, not ${options.firstNumber}`)
  }
  const seen = new Set<string>()
  for (const { id, date, reviewedOn } of expenses) {
    if (seen.has(id)) throw new RangeError(`The expense ${id} is there twice`)
    seen.add(id)
    requireDate(date, `The expense ${id}: the date`)
    requireDate(reviewedOn, `The expense ${id}: the day of the review`)
  }
  return expenses
    .toSorted((a, b) => Number(a.reviewedOn > b.reviewedOn) - Number(a.reviewedOn < b.reviewedOn))
    .map((expense, index) => entryOf(expense, options, options.firstNumber + index))
}

function entryOf(expense: ReviewedExpense, options: EntryOptions, number: number): Entry {
  const { id, employee } = expense
  const lines: EntryLine[] = []
  // A trip can be worth nothing. It has its entry all the same, with both of its sides.
  const isZero = expense.lines.length > 0 && expense.lines.every(({ net, vat }) => net === 0 && vat === 0)
  const book = (amount: number, line: Omit<EntryLine, 'debit' | 'credit'>) => {
    if (amount === 0 && !isZero) return
    if (!line.account.trim()) throw new RangeError(`The expense ${id}: an account is empty`)
    if (!line.accountName.trim()) throw new RangeError(`The expense ${id}: the name of ${line.account} is empty`)
    lines.push({ ...line, debit: Math.max(amount, 0), credit: Math.max(-amount, 0) })
  }

  let gross = 0
  for (const { account, accountName, vatRate, net, vat, vatAccount, vatAccountName, project } of expense.lines) {
    if (vatRate !== null && (!Number.isSafeInteger(vatRate) || vatRate < 0)) {
      throw new RangeError(`The expense ${id}: the VAT rate ${vatRate} is not in hundredths of a percent`)
    }
    const total = whole(whole(net, id) + whole(vat, id), id)
    gross = whole(gross + total, id)
    const cost = { kind: 'expense', account, accountName, vatRate, project, original: null } as const
    if (vatAccount === null) {
      book(total, cost)
    } else {
      book(net, cost)
      const name = vatAccountName ?? ''
      book(vat, { kind: 'vat', account: vatAccount, accountName: name, vatRate, project: null, original: null })
    }
  }
  if (lines.length === 0) throw new RangeError(`The expense ${id} has no amount to book`)
  book(-gross, {
    kind: 'employee',
    account: employee.account,
    accountName: options.employeesAccountName,
    vatRate: null,
    project: null,
    original: originalOf(expense, gross),
  })
  requireBalance(lines, id)

  return {
    number,
    journal: options.journal,
    journalName: options.journalName,
    date: expense.reviewedOn,
    receiptDate: expense.date,
    receiptRef: expense.receiptRef,
    text: expense.text,
    expenseId: id,
    reportId: expense.reportId,
    employee: { id: employee.id, name: employee.name },
    currency: options.currency,
    lines,
  }
}

function originalOf({ id, original }: ReviewedExpense, gross: number): EntryLine['original'] {
  if (original === null) return null
  const { amount, currency } = original
  whole(amount, id)
  if (Math.sign(amount) !== Math.sign(gross)) {
    throw new RangeError(`The expense ${id}: the original amount and the booked amount do not have the same sign`)
  }
  if (!isCurrencyCode(currency)) {
    throw new RangeError(`The expense ${id}: ${JSON.stringify(currency)} is not the code of a currency`)
  }
  return { amount: -amount, currency }
}

function whole(amount: number, id: string): number {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`The expense ${id}: ${amount} is not a whole number of the smallest unit`)
  }
  return amount
}

/** The last guard before the accounts of a company, in arithmetic that cannot round. */
function requireBalance(lines: readonly EntryLine[], id: string): void {
  const difference = lines.reduce((sum, line) => sum + BigInt(line.debit) - BigInt(line.credit), 0n)
  if (difference !== 0n) throw new Error(`The expense ${id}: the entry is out of balance by ${difference}`)
}
