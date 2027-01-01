import type {
  AnyCountry,
  DistanceUnit,
  ExpenseRule,
  Level,
  PolicyDetail,
  PolicyRule,
  TaxMode,
  TimeZone,
} from '@reimbear/core'
import type { KeptReading, ReadFacts } from '@reimbear/reading'
import type {
  ApprovalRow,
  accountingSettings,
  ExpenseLineRow,
  ExpenseRow,
  ExpenseTaxRow,
  MileageTripRow,
  ReportCommentRow,
  ReportRow,
  ReportStepRow,
} from '../db/expense-schema.ts'
import type { Locale } from '../jobs/email.ts'
import type { Rate } from '../rates/rates.ts'

// What the areas of the business code hand to one another. Types only.

/** What the approver and the accountant should look at, beside the rules of the company. */
export type ExpenseFlag =
  | 'charged-far-from-rate'
  | 'rate-not-verified'
  | 'vat-differs'
  | 'unusual-rate'
  | 'rates-unknown'
  | 'differs-from-reading'
  | 'doubted-by-reading'
  | 'invoice-needs-company-name'
  | 'new-vehicle'
  | 'vehicle-changed'
  | 'mileage-limit'
  | 'rate-set-by-driver'
  | 'typed-by-hand'
  | 'mileage-year-set-right'
  | 'distance-changed'
  | 'distance-not-measured'

/**
 * A field that a person changed, typed or confirmed. `read` is null when nothing was read. Amounts are decimal texts in
 * the currency of their side, such as `46.50`. Taxes are those of each rate, such as `2.6% 0.26, 8.1% 3.48`, and empty
 * when there is none. A distance is in metres, there and back when the way counts twice, and `read` is what was measured.
 * The facts for the policy have the names that an expense has for them: a city is its name, with its region and country
 * where both sides have the same one, and a number is in digits. `sent` is empty for one that was read and taken out.
 */
export type ChangedField = {
  field:
    | 'merchant'
    | 'merchantLatin'
    | 'country'
    | 'spentOn'
    | 'currency'
    | 'amount'
    | 'taxes'
    | 'distance'
    | keyof ReadFacts
  read: string | null
  sent: string
}

/** `rule` is the rule as it was, and null for a flag. */
export type Finding = {
  kind: ExpenseRule['kind'] | PolicyRule['kind'] | ExpenseFlag
  level: Level
  rule: ExpenseRule | PolicyRule | null
  /**
   * For the three flags of a reading, and for `distance-changed`. `typed-by-hand` has none when nothing was read. For the
   * two kinds of the policy, `fields` is empty and `policy` says what was compared. `official` is for
   * `charged-far-from-rate`, without fields: the rate that was compared, and who published it. What was sent before
   * version 1.1 lacks it.
   */
  detail?: { fields: ChangedField[]; policy?: PolicyDetail; official?: Rate }
  otherExpenseId: string | null
  explanation: string | null
}

export type FullExpense = {
  row: ExpenseRow
  lines: ExpenseLineRow[]
  taxes: ExpenseTaxRow[]
  trip: MileageTripRow | null
  reading: KeptReading | null
  findings: Finding[]
}

export type FullReport = {
  row: ReportRow
  expenses: FullExpense[]
  steps: ReportStepRow[]
  approvals: ApprovalRow[]
  comments: ReportCommentRow[]
  /** The round whose submission this shows, for whoever may not see the draft. Null: the report as it is now. */
  asSentInRound: number | null
}

/**
 * What a report comes to when it is sent. `total` is what is owed, and what everybody is shown. `paidOut` leaves out
 * what a trip takes back, so that nothing passes below the amount of a second approval beside such a trip.
 */
export type ReportTotals = { total: number; paidOut: number }

/** An expense as the accountant booked it, in the currency of the company. `original` is what was paid in another. */
export type BookedExpense = {
  expenseId: string
  reportId: string
  ownerId: string
  ownerName: string
  spentOn: string
  reviewedOn: string
  text: string
  receiptId: string | null
  project: string | null
  original: { amount: number; currency: string } | null
  lines: {
    /** Null where no rate is known: see `bookedLines`. */
    vatRate: number | null
    gross: number
    vat: number
    recoverable: number
    account: string
    accountName: string
    vatAccount: string | null
    vatAccountName: string | null
  }[]
}

export type AccountingSettings = Omit<typeof accountingSettings.$inferSelect, 'retentionYears'> & {
  country: AnyCountry
  currency: string
  locale: Locale
  /** It decides which day it is for the company. */
  timeZone: TimeZone
  distanceUnit: DistanceUnit
  taxMode: TaxMode
  /**
   * The period in force: the one that the company chose, or else that of its country. Null where there is neither, and
   * nothing is then ever erased.
   */
  retentionYears: number | null
}

/** Who moves a report, and in what capacity. `actingFor` is the absent person whom a substitute replaces. */
export type Actor =
  | { as: 'owner' | 'accountant' | 'exporter' | 'payer'; userId: string }
  | { as: 'approver'; userId: string; actingFor: string | null }
