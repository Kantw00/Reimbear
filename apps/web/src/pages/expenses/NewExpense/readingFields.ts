import {
  currencyOf,
  formatAmount,
  formatPrice,
  isAnyCountry,
  isCurrencyCode,
  linesOfTaxes,
  type RegionalLocale,
  type TaxMode,
} from '@reimbear/core'
import type { ReadingFields } from '../../../expenses/reading/useReading.ts'
import { compareFact, FACT_FIELDS, type FactField, isBlank, patchOf } from './facts.ts'
import {
  type Form,
  type FormContext,
  isAsPrinted,
  LABEL_LENGTH,
  type LineDraft,
  linesOf,
  proposedVat,
  type ReadField,
  rateText,
  textOf,
} from './form.ts'
import { factsFor, type PolicyFacts } from './policyUse.ts'

export const READ_FIELDS = ['merchant', 'country', 'date', 'total', 'currency', 'taxes', 'tip', 'kind'] as const

/** As many lines or taxes as the server takes. */
const MOST_ROWS = 10

/**
 * A field of the form that a reading has a value for. Of these, a `ReadField` waits for an answer when the reading was
 * unsure of it. The facts for the policy are among them.
 */
export type FormField = ReadField | 'merchantLatin'

export type FillContext = {
  home: string
  /** As in `FormContext`. */
  taxMode?: TaxMode | undefined
  companyCurrency: string
  locale: RegionalLocale
  categories: readonly { id: string; archived: boolean; kind?: string | null }[]
  /** The facts that the policy of the company goes by: none without one, and null while that is not known. */
  facts?: PolicyFacts | null
  asksWho: ReadonlySet<string>
  /** Whoever fills in the form: at the table, most of the time. */
  person: string | null
}

/** What was done with each field on this page. */
export type Hands = {
  /** Not to be filled in: something was typed there, even if it is empty since or cannot be read yet. */
  touched: ReadonlySet<FormField>
  /** Filled in from a reading, and not changed since. */
  filled: ReadonlySet<FormField>
  /** The field in which the person is now, or null. Nothing changes under their hands. */
  busy: FormField | null
}

type Proposal = { patch: Partial<Form>; names: FormField[] }

/**
 * What a reading fills in. A field takes a value only while it is empty and untouched. The country and the currency are
 * never empty, since the form starts at home: untouched is enough there, as long as nothing typed depends on them.
 */
export function proposalOf(read: ReadingFields, form: Form, hands: Hands, context: FillContext): Proposal {
  const { touched, filled, busy } = hands
  const isEmpty = emptyFields(form, context)
  const isInHand = (name: FormField) => touched.has(name) || busy === name
  // An amount that was typed is in the currency beside it, whoever put that there.
  const isPriced = touched.has('total') || touched.has('tip')
  // Another country puts other fields in the place of those for the taxes and the tip, and takes away what is in them.
  const isCountryHeld = (['country', 'taxes', 'tip'] as const).some(isInHand)
  const isElsewhere = read.country.value !== null && read.country.value !== form.country
  // While the person is in one of these fields, the taxes wait for the country that they belong to.
  const isTaxHeld = isElsewhere && isCountryHeld && !touched.has('country')
  const isOpen = (name: FormField) =>
    !isInHand(name) &&
    (isEmpty[name] || filled.has(name)) &&
    !(name === 'currency' && isPriced) &&
    !(name === 'country' && isCountryHeld) &&
    !(name === 'taxes' && isTaxHeld)
  return propose(read, form, isOpen, context)
}

/** What a click on one value that was read puts in the form. */
export function proposalFor(name: FormField, read: ReadingFields, form: Form, context: FillContext): Proposal {
  // An amount is nothing without its currency, and the currency follows the country as when that is chosen by hand.
  const follows =
    name === 'total' || (name === 'country' && form.currency === (form.country && currencyOf(form.country)))
  const isWith = (one: FormField) =>
    (one === 'currency' && follows) || (one === 'merchantLatin' && name === 'merchant' && form.merchantLatin === '')
  return propose(read, form, (one) => one === name || isWith(one), context)
}

function propose(read: ReadingFields, form: Form, isOpen: (name: FormField) => boolean, context: FillContext) {
  const patch: Partial<Form> = {}
  const names: FormField[] = []
  const put = (name: FormField, values: Partial<Form>) => {
    // What is there already is no news.
    if (Object.entries(values).every(([key, value]) => isSame(value, form[key as keyof Form]))) return
    names.push(name)
    Object.assign(patch, values)
  }
  const { merchant, date, tip, categoryId } = read

  if (merchant.value && isOpen('merchant')) {
    put('merchant', { merchant: merchant.value })
    if (isOpen('merchantLatin')) put('merchantLatin', { merchantLatin: read.merchantLatin ?? '' })
  }
  if (date.value !== null && isOpen('date')) put('date', { spentOn: date.value })

  const { value: country } = read.country
  if (isAnyCountry(country) && isOpen('country')) put('country', { country })
  const { value: currency } = read.currency
  if (currency !== null && isCurrencyCode(currency) && isOpen('currency')) {
    put('currency', { currency })
  }

  const next = { ...form, ...patch }
  // The smallest unit of a yen is not that of a euro.
  if (currency !== null && currency === next.currency) {
    const total = read.total.value ?? 0
    if (total > 0 && isOpen('total')) put('total', { amount: total })
    const taxes = isOpen('taxes') ? taxesFrom(read, { ...next, ...patch }, context) : null
    if (taxes !== null) put('taxes', taxes)
    if (tip.value !== null && tip.value > 0 && isOpen('tip')) put('tip', { tip: tip.value })
  }

  if (
    categoryId &&
    categoryId !== form.categoryId &&
    isOpen('kind') &&
    context.categories.some(({ id, archived }) => id === categoryId && !archived)
  ) {
    const asksWho = context.asksWho.has(categoryId) && form.attendees.length === 0 && context.person !== null
    put('kind', { categoryId, ...(asksWho && { attendees: [context.person as string] }) })
  }

  const kind = kindOf(patch.categoryId ?? form.categoryId, context)
  for (const name of context.facts ? factsFor(context.facts, kind) : []) {
    const fact = patchOf(name, read.facts ?? {})
    if (fact !== null && isOpen(name)) put(name, fact)
  }
  return { patch, names }
}

/** What a category stands for, or null. */
export const kindOf = (categoryId: string | null, { categories }: Pick<FillContext, 'categories'>): string | null =>
  categories.find(({ id }) => id === categoryId)?.kind ?? null

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

/** The taxes that were read: as lines of VAT by rate, or as they are printed. Null when they do not fit. */
function taxesFrom(read: ReadingFields, form: Form, context: FillContext): Partial<Form> | null {
  const { locale } = context
  const { value: taxes } = read.taxes
  if (taxes === null || taxes.some(({ rate, amount }) => amount < 0 || (rate !== null && rate < 0))) return null
  if (isAsPrinted(form.country, context)) {
    if (taxes.length === 0 || taxes.length > MOST_ROWS) return null
    return {
      taxes: taxes.map(({ label, rate, amount }, key) => ({
        key,
        label: label.slice(0, LABEL_LENGTH),
        rate: rateText(rate, locale),
        amount,
      })),
    }
  }
  // The lines divide the amount of the receipt, and would not add up to another one.
  if (form.amount === null || form.amount !== read.total.value) return null
  const lines = linesOfTaxes(form.amount, taxes)
  if (lines === null || lines.length === 0 || lines.length > MOST_ROWS) return null
  const proposed = proposedVat(
    lines.map(({ vatRate: rate, gross }) => ({ rate, gross })),
    form.tip ?? read.tip.value,
  )
  return {
    lines: lines.map(
      ({ vatRate, gross, vat }, key): LineDraft => ({
        key,
        rate: vatRate,
        gross,
        vat: vat === proposed[key] ? 'calculated' : vat,
      }),
    ),
  }
}

/** Nobody has chosen a rate or typed a tax: what the form shows then is its own proposal. */
const hasNoLine = ({ lines }: Form) =>
  lines.length === 1 && lines.every(({ rate, vat }) => rate === null && vat === 'calculated')
const hasNoTax = ({ taxes }: Form) =>
  taxes.every(({ label, rate, amount }) => label.trim() === '' && rate.trim() === '' && amount === null)

function emptyFields(form: Form, context: FillContext): Record<FormField, boolean> {
  const { home, companyCurrency } = context
  return {
    merchant: textOf(form.merchant) === null,
    merchantLatin: textOf(form.merchantLatin) === null,
    date: form.spentOn === null,
    // Another country asks for other taxes, and would put aside those that were typed.
    country: (form.country === null || form.country === home) && hasNoLine(form) && hasNoTax(form),
    // An amount that was typed is in the currency beside it.
    currency:
      (form.currency === null || form.currency === companyCurrency) && form.amount === null && form.tip === null,
    total: form.amount === null,
    taxes: isAsPrinted(form.country, context) ? hasNoTax(form) : hasNoLine(form),
    tip: form.tip === null,
    kind: form.categoryId === null,
    ...ofEachFact((name) => isBlank(form[name])),
  }
}

const ofEachFact = <Value>(of: (name: FactField) => Value) =>
  Object.fromEntries(FACT_FIELDS.map((name) => [name, of(name)])) as Record<FactField, Value>

/** An amount as it was read, in the currency of the receipt, whatever the form says. */
export function amountRead(read: ReadingFields, amount: number, locale: RegionalLocale): string {
  const { value: currency } = read.currency
  if (currency !== null && isCurrencyCode(currency)) return formatAmount(amount, currency, locale)
  // Without a currency that exists, a reading counts in hundredths.
  return `${currency ?? ''} ${formatPrice(`${amount}e-2`, locale, { least: 2, most: 2 })}`.trim()
}

type Compared = 'empty' | 'same' | 'other'
export type Comparison = Record<FormField, Compared>

/** How each field stands beside what was read. */
export function compare(
  read: ReadingFields,
  form: Form,
  context: Pick<FormContext, 'home' | 'taxMode' | 'standardRate'>,
): Comparison {
  const of = (value: unknown, readValue: unknown): Compared =>
    value === readValue ? 'same' : value === null ? 'empty' : 'other'
  const readTaxes = read.taxes.value ?? []
  const taxes = isAsPrinted(form.country, context)
    ? hasNoTax(form)
      ? null
      : named(form.taxes) === named(readTaxes)
    : hasNoLine(form)
      ? null
      : sorted(linesOf(form, context.standardRate).map(({ vat }) => vat)) ===
        sorted(readTaxes.map(({ amount }) => amount))
  return {
    merchant: of(textOf(form.merchant), read.merchant.value),
    merchantLatin: of(textOf(form.merchantLatin), read.merchantLatin),
    date: of(form.spentOn, read.date.value),
    country: of(form.country, read.country.value),
    total: of(form.amount, read.total.value),
    currency: of(form.currency, read.currency.value),
    taxes: taxes === null ? 'empty' : taxes ? 'same' : 'other',
    // Most receipts have none, and a reading then says zero.
    tip: of(form.tip || null, read.tip.value || null),
    // The category is that of the company, and the receipt does not name it.
    kind: read.categoryId ? of(form.categoryId, read.categoryId) : 'same',
    ...ofEachFact((name) => compareFact(name, form, read.facts)),
  }
}

/** Taxes as a text, to compare them: with their names where they are kept as they are printed. */
const named = (taxes: readonly { label: string; amount: number | null }[]) =>
  taxes.flatMap(({ label, amount }) => (amount === null ? [] : [`${label.trim()} ${amount}`])).join()

/** By rate, by amount alone: the names are not kept, and a line without VAT is on no receipt. */
const sorted = (amounts: readonly (number | null)[]) =>
  amounts
    .map((amount) => amount ?? 0)
    .filter((amount) => amount !== 0)
    .sort((a, b) => a - b)
    .join()
