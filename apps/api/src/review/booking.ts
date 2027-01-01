import { type AnyCountry, bookLines, keepsTaxesAsPrinted } from '@reimbear/core'
import { isFrenchAccount } from '@reimbear/exports'
import { asc, eq, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { category, type ExpenseLineRow, type ExpenseRow } from '../db/expense-schema.ts'
import type { AccountingSettings } from '../reports/shapes.ts'

/** What keeps a line from being booked, from the first to mend. */
export const BOOKING_PROBLEMS = ['ACCOUNT_MISSING', 'ACCOUNT_INVALID', 'VAT_ACCOUNT_MISSING'] as const
export type BookingProblem = (typeof BOOKING_PROBLEMS)[number]

type Account = { account: string | null; name: string | null }

/** A line in the accounts of the company. The names say which account is meant, and an account can lack one. */
export type Booked = {
  gross: number
  vat: number
  recoverable: number
  /** How much of the VAT is recovered. */
  percent: number
  account: string | null
  accountName: string | null
  /** Null where no VAT is recovered. */
  vatAccount: string | null
  vatAccountName: string | null
}
export type LineBooking = { booked: Booked; problems: BookingProblem[] }

type CategoryRow = typeof category.$inferSelect

/** The accounts that the categories of a company name. */
export type Chart = { categories: ReadonlyMap<string, CategoryRow>; names: ReadonlyMap<string, string> }

export async function chartOf(tx: Tx, companyId: string): Promise<Chart> {
  const rows = await tx
    .select()
    .from(category)
    .where(eq(category.companyId, companyId))
    .orderBy(sql`${category.archivedAt} is not null`, asc(category.position), asc(category.id))
  const names = new Map<string, string>()
  for (const { account, name } of rows.flatMap((row) => [costAccountOf(row), vatAccountOf(row)])) {
    if (account !== null && name !== null && !names.has(account)) names.set(account, name)
  }
  return { categories: new Map(rows.map((row) => [row.id, row])), names }
}

/**
 * How the lines of an expense are booked, in their order, or would be: the accounts and the recovery that the accountant
 * chose for a line, or else those of the category.
 */
export function bookExpense(
  { amount, companyAmount, country, categoryId }: ExpenseRow,
  lines: readonly ExpenseLineRow[],
  settings: Pick<AccountingSettings, 'country' | 'taxMode' | 'vatRegistered'>,
  { categories, names }: Chart,
): LineBooking[] {
  if (amount === null || companyAmount === null) throw new Error('An expense without an amount was submitted')
  const byDefault = categoryId === null ? undefined : categories.get(categoryId)
  // The VAT of another country is asked back from that country, and a tax that is kept as printed is cost, whatever the
  // accountant or the category says.
  const recovers = settings.vatRegistered && country !== null && !keepsTaxesAsPrinted(country, settings)
  const withPercent = lines.map((line) => ({
    ...line,
    recoveryPercent: recovers ? (line.recoveryPercent ?? byDefault?.vatRecoveryPercent ?? 0) : 0,
  }))
  const amounts = bookLines({ amount, companyAmount, lines: withPercent })
  return withPercent.map((line, index) => {
    const booked = amounts[index]
    if (!booked) throw new Error('A line was not booked')
    const cost = chosen(line.account, byDefault ? costAccountOf(byDefault) : NO_ACCOUNT, names)
    const vat =
      booked.recoverable === 0 ? null : chosen(line.vatAccount, byDefault ? vatAccountOf(byDefault) : NO_ACCOUNT, names)
    return {
      booked: {
        ...booked,
        percent: line.recoveryPercent,
        account: cost.account,
        accountName: cost.name,
        vatAccount: vat?.account ?? null,
        vatAccountName: vat?.name ?? null,
      },
      problems: problemsOf(cost, vat, settings.country),
    }
  })
}

/** How the lines of a reviewed expense were booked. */
export function bookedOf(line: ExpenseLineRow): LineBooking {
  const { bookedGross: gross, bookedVat: vat, bookedRecoverable: recoverable, bookedPercent: percent } = line
  if (gross === null || vat === null || recoverable === null || percent === null) {
    throw new Error('A line of a reviewed expense is not booked')
  }
  return {
    booked: {
      gross,
      vat,
      recoverable,
      percent,
      account: line.bookedAccount,
      accountName: line.bookedAccountName,
      vatAccount: line.bookedVatAccount,
      vatAccountName: line.bookedVatAccountName,
    },
    problems: [],
  }
}

/** `vat` is null where no VAT is recovered. */
function problemsOf(cost: Account, vat: Account | null, country: AnyCountry): BookingProblem[] {
  // A reviewed report has no way back, and the export of an account that a FEC cannot name is refused.
  const isInvalid = ({ account }: Account) => country === 'FR' && account !== null && !isFrenchAccount(account)
  const found: Record<BookingProblem, boolean> = {
    ACCOUNT_MISSING: isIncomplete(cost),
    ACCOUNT_INVALID: isInvalid(cost) || (vat !== null && isInvalid(vat)),
    VAT_ACCOUNT_MISSING: vat !== null && isIncomplete(vat),
  }
  return BOOKING_PROBLEMS.filter((problem) => found[problem])
}

const NO_ACCOUNT: Account = { account: null, name: null }

function isIncomplete({ account, name }: Account): boolean {
  return account === null || name === null
}

/** A line has no name for its own account: it is the one that a category gives, the category of the expense first. */
function chosen(own: string | null, byDefault: Account, names: Chart['names']): Account {
  const account = given(own)
  if (account === null) return byDefault
  if (account === byDefault.account && byDefault.name !== null) return byDefault
  return { account, name: names.get(account) ?? null }
}

const costAccountOf = ({ account, accountName }: CategoryRow): Account => accountFrom(account, accountName)
const vatAccountOf = ({ vatAccount, vatAccountName }: CategoryRow): Account => accountFrom(vatAccount, vatAccountName)

/** A name without its account names nothing. */
function accountFrom(number: string | null, name: string | null): Account {
  const account = given(number)
  return account === null ? NO_ACCOUNT : { account, name: given(name) }
}

function given(text: string | null): string | null {
  return text?.trim() || null
}
