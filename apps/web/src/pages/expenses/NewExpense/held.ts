import { type Changes, type Content, type Dropped, type Expense, type FormContext, isAsPrinted } from './form.ts'

type Company = Pick<FormContext, 'home' | 'taxMode' | 'companyCurrency'>

/** What the server holds of an expense, in the terms in which a form sends it. Nothing is proposed or filled in here. */
export function heldOf(expense: Expense, company: Company): Content {
  const { companyCurrency } = company
  const asPrinted = isAsPrinted(expense.country, company)
  // Taxes at home are from before the company had rates: nobody chose the line beside them.
  const lines = expense.taxes.length > 0 ? [] : expense.lines
  return {
    merchant: expense.merchant,
    merchantLatin: expense.merchantLatin,
    spentOn: expense.spentOn,
    country: expense.country,
    currency: expense.currency,
    amount: expense.amount,
    chargedAmount:
      expense.currency === companyCurrency ? undefined : expense.rateSource === 'card' ? expense.companyAmount : null,
    tip: expense.tip,
    // Beside taxes as printed, the one line is the work of the server.
    lines: asPrinted ? undefined : lines.map(({ vatRate, gross, vat }) => ({ vatRate, gross, vat })),
    taxes: asPrinted ? expense.taxes.map(({ label, rate, amount }) => ({ label, rate, amount })) : undefined,
    categoryId: expense.categoryId,
    projectId: expense.projectId,
    attendees: expense.attendees,
    receiptId: expense.receiptId,
    ...{ meal: expense.meal, people: expense.people, nights: expense.nights },
    ...{ city: expense.city, cityId: expense.cityId, travelsBy: expense.travelsBy },
    ...{ fromCity: expense.fromCity, fromCityId: expense.fromCityId },
    ...{ toCity: expense.toCity, toCityId: expense.toCityId },
    ...{ bookedOn: expense.bookedOn, departsOn: expense.departsOn },
    confirmedFields: expense.confirmedFields as NonNullable<Changes['confirmedFields']>,
  }
}

/** What the server holds once it has taken these changes, without what it drops by itself. */
export function heldAfter(held: Content, changes: Changes, company: Company): Content {
  const { companyCurrency } = company
  const next: Content = { ...held, ...changes }
  const isReplaced = (part: 'amount' | 'currency') => held[part] !== null && held[part] !== next[part]
  const asPrinted = isAsPrinted(next.country ?? null, company)
  // What the card was charged was about one amount in one currency.
  const goes = changes.chargedAmount === undefined && (isReplaced('amount') || isReplaced('currency'))
  return {
    ...next,
    chargedAmount: next.currency === companyCurrency ? undefined : goes ? null : (next.chargedAmount ?? null),
    lines: asPrinted ? undefined : (next.lines ?? []),
    taxes: asPrinted ? (next.taxes ?? []) : undefined,
  }
}

/** What went without being asked for between two states of an expense, when the answer that said it was lost. */
export function droppedBetween(before: Expense, after: Expense, sent: Changes, company: Company): Dropped | null {
  const [wasPrinted, isPrinted] = [before, after].map(({ country }) => isAsPrinted(country, company))
  const lines = isPrinted && !wasPrinted ? before.lines : []
  const taxes = after.country !== null && !isPrinted ? before.taxes : []
  const isGone = (source: Expense['rateSource']) =>
    sent.chargedAmount === undefined && before.rateSource === source && after.rateSource !== source
  const chargedAmount = isGone('card') ? before.companyAmount : null
  const typedRate = isGone('typed') ? before.rate : null
  if (lines.length + taxes.length === 0 && chargedAmount === null && typedRate === null) return null
  return { lines, taxes, chargedAmount, typedRate }
}
