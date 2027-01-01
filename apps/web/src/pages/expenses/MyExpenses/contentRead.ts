import { keepsTaxesAsPrinted, linesOfTaxes } from '@reimbear/core'
import type { ReadFacts } from '@reimbear/reading'
import { type FactField, type FactPatch, isBlank, patchOf } from '../NewExpense/facts.ts'
import { factsFor } from '../NewExpense/policyUse.ts'
import type { OwnExpense } from './items.ts'
import type { Expense, Home } from './load.ts'

/**
 * What an expense gets from its receipt when nothing is left to ask: the reading is sure of what it found, that is all
 * the expense needs, and the person typed nothing yet. Null when somebody has to look at it first.
 */
export function contentRead({ expense, reading }: OwnExpense, company: Home) {
  const { country: home, taxMode, owed, categories, policyFacts } = company
  if (reading.state !== 'done' || reading.doubts > 0 || home === null || !isUntouched(expense)) return null
  const { fields } = reading
  const [merchant, spentOn, country, currency, amount, printed] = [
    fields.merchant.value,
    fields.date.value,
    fields.country.value,
    fields.currency.value,
    fields.total.value,
    fields.taxes.value,
  ]
  if (merchant === null || spentOn === null || country === null || currency === null) return null
  if (amount === null || printed === null) return null
  // A new expense starts at home, in the currency of the company. Anything else was chosen by the person.
  if (![null, home, country].includes(expense.country)) return null
  if (![null, owed.currency, currency].includes(expense.currency)) return null

  const categoryId = expense.categoryId ?? fields.categoryId ?? null
  const category = categoryId === null ? undefined : categories.get(categoryId)
  if (!category || category.archived || (category.needsAttendees && expense.attendees.length === 0)) return null

  // What the policy goes by comes along: whoever approves is told of what was read and is not in the expense.
  const facts = factsFor(policyFacts, category.kind).filter((name) => isBlank(expense[name]))
  if (facts.some((name) => fields.facts?.[name]?.certain === false)) return null

  const taxes = printed.map(({ label, rate, amount }) => ({ label: onOneLine(label), rate, amount }))
  // The VAT of the country of the company is booked by rate, if it has rates. All other taxes are kept as printed.
  const isPrinted = keepsTaxesAsPrinted(country, { country: home, taxMode })
  const lines = isPrinted ? null : linesOfTaxes(amount, taxes)
  if (!isPrinted ? lines === null : taxes.some(({ label }) => label === '')) return null
  return {
    merchant: onOneLine(merchant),
    merchantLatin: fields.merchantLatin === null ? null : onOneLine(fields.merchantLatin),
    spentOn,
    country,
    currency,
    amount,
    tip: fields.tip.value || null,
    categoryId,
    ...(lines === null ? { taxes } : { lines }),
    ...factsRead(facts, fields.facts ?? {}),
  }
}

const factsRead = (names: readonly FactField[], facts: ReadFacts): FactPatch =>
  Object.assign({}, ...names.map((name) => patchOf(name, facts)))

export type ContentRead = NonNullable<ReturnType<typeof contentRead>>

/** Whether nothing that a receipt says was typed, nor anything about its rate. */
function isUntouched(expense: Expense): boolean {
  const { kind, merchant, merchantLatin, spentOn, amount, tip, lines, taxes, rateSource, confirmedFields } = expense
  return (
    kind === 'purchase' &&
    [merchant, merchantLatin, spentOn, amount, tip].every((value) => value === null) &&
    [lines, taxes, confirmedFields].every((list) => list.length === 0) &&
    rateSource !== 'card' &&
    rateSource !== 'typed'
  )
}

/** A receipt can print a name on two lines. */
const onOneLine = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()
