import { assertWhole } from './money.ts'

/** What a finding does: a warning is shown, a blocking one keeps the expense from being submitted. */
export type Level = 'warn' | 'block'

/**
 * A spending rule of a company. Its amounts are in the currency of the company. `category` is the identifier of a
 * category of the company: it is compared as it is, and says nothing about the name.
 */
export type ExpenseRule =
  | { kind: 'limit'; category: string; max: number; currency: string; level: Level }
  | { kind: 'receipt-required'; above: number; currency: string; level: Level }
  | { kind: 'max-delay'; days: number; level: Level }
  | { kind: 'duplicate'; level: Level }

/** What the rules look at in an expense. `companyAmount` is `amount` in the currency of the company. */
export type CheckedExpense = {
  id: string
  personId: string
  category: string
  date: string
  merchant: string
  amount: number
  currency: string
  companyAmount: number
  hasReceipt: boolean
  receiptHash: string | null
}

/** A rule that an expense does not follow. `otherId` is the other expense of a duplicate. */
export type RuleFinding = { kind: ExpenseRule['kind']; level: Level; otherId?: string }

/** `others` may hold the expense itself: one with the same `id` is never its duplicate. */
type Context = { companyCurrency: string; submittedOn: string; others: readonly CheckedExpense[] }

/** Checks an expense against the rules of its company. Blocking findings come first, then the order of the rules. */
export function checkExpense(expense: CheckedExpense, rules: readonly ExpenseRule[], context: Context): RuleFinding[] {
  const findings = rules.flatMap((rule) => applyRule(expense, rule, context))
  return [
    ...findings.filter((finding) => finding.level === 'block'),
    ...findings.filter((finding) => finding.level === 'warn'),
  ]
}

function applyRule(expense: CheckedExpense, rule: ExpenseRule, context: Context): RuleFinding[] {
  const { kind, level } = rule
  const findingIf = (broken: boolean): RuleFinding[] => (broken ? [{ kind, level }] : [])
  switch (kind) {
    case 'limit': {
      const above = isAbove(expense, rule.max, rule.currency, context)
      return findingIf(above && expense.category === rule.category)
    }
    case 'receipt-required': {
      const above = isAbove(expense, rule.above, rule.currency, context)
      return findingIf(above && !expense.hasReceipt)
    }
    case 'max-delay':
      assertWhole(rule.days, 'the delay in days')
      return findingIf(dayNumber(context.submittedOn) - dayNumber(expense.date) > rule.days)
    case 'duplicate':
      return context.others
        .filter((other) => other.id !== expense.id && isDuplicate(expense, other))
        .map((other) => ({ kind, level, otherId: other.id }))
  }
}

/** Refuses a rule in another currency: comparing its amount would give an answer that means nothing. */
function isAbove(expense: CheckedExpense, amount: number, currency: string, context: Context): boolean {
  if (currency !== context.companyCurrency) {
    throw new RangeError(`A rule is in ${currency}, but the currency of the company is ${context.companyCurrency}`)
  }
  assertWhole(amount, 'the amount of the rule')
  assertWhole(expense.companyAmount, 'the amount of the expense')
  return expense.companyAmount > amount
}

/** The number of a calendar day, so that two days can be subtracted whatever the time zone and the season. */
function dayNumber(date: string): number {
  const time = Date.parse(`${date}T00:00:00Z`)
  // A day that does not exist, such as 30 February, is moved to the next month instead of being refused.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Not a date written as YYYY-MM-DD: ${JSON.stringify(date)}`)
  }
  return time / 86_400_000
}

function isDuplicate(expense: CheckedExpense, other: CheckedExpense): boolean {
  if (expense.receiptHash !== null && expense.receiptHash === other.receiptHash) return true
  return (
    expense.personId === other.personId &&
    expense.date === other.date &&
    expense.amount === other.amount &&
    expense.currency === other.currency &&
    plainMerchant(expense.merchant) === plainMerchant(other.merchant)
  )
}

/**
 * The name of a merchant without case, accents, punctuation or repeated spaces: two that differ only in these are the
 * same shop. Its hash may be stored to find duplicates, so whoever changes what it returns writes those again.
 */
export function plainMerchant(merchant: string): string {
  return (
    merchant
      .normalize('NFKD')
      // Upper case rather than lower, because it also makes `Straße` and `STRASSE` the same.
      .toUpperCase()
      .replace(/[\p{M}\p{P}\p{S}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  )
}
