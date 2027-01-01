import type { paths } from '@reimbear/api-types'
import {
  formatNumber,
  keepsTaxesAsPrinted,
  linesOfTaxes,
  type RegionalLocale,
  type TaxMode,
  vatOf,
} from '@reimbear/core'
import { highestRate } from '../../../expenses/highestRate.ts'
import { CITY_PAIRS, type FormFacts, factsOf, NO_FACTS } from './facts.ts'

export type Expense = paths['/api/expenses/{id}']['get']['responses'][200]['content']['application/json']
export type Dropped = NonNullable<
  paths['/api/expenses/{id}']['patch']['responses'][200]['content']['application/json']['dropped']
>
export type Changes = Omit<
  paths['/api/expenses/{id}']['patch']['requestBody']['content']['application/json'],
  'version' | 'reportId' | 'note' | 'typedRate'
>
/** The fields that a reading can be unsure of. */
export type ReadField = NonNullable<Changes['confirmedFields']>[number]

/** A VAT rate in hand. The last line has no amount of its own: it takes what the others leave. */
export type LineDraft = {
  key: number
  /**
   * In hundredths of a percent. Null until one is chosen: a single line then takes the usual rate of the country.
   * `unclear` while another rate is being typed and cannot be read, where nothing is proposed.
   */
  rate: number | null | 'unclear'
  gross: number | null
  /** What the person typed, null while it cannot be read. Without it, the VAT follows from the rate. */
  vat: number | null | 'calculated'
}

/** A tax as the receipt prints it. The rate is what was typed. */
export type TaxDraft = { key: number; label: string; rate: string; amount: number | null }

/** A field that asks which of two amounts is meant. Until it is answered, its value is null. */
export type Question = { part: 'amount' | 'companyAmount' | 'lines' | 'taxes' | 'tip'; field: string }

/** An expense in the hands of its owner. Amounts are in the smallest unit of the currency. */
export type Form = FormFacts & {
  merchant: string
  merchantLatin: string
  spentOn: string | null
  country: string | null
  currency: string | null
  amount: number | null
  /** What the card was charged, in the currency of the company. */
  charged: number | null
  lines: LineDraft[]
  taxes: TaxDraft[]
  tip: number | null
  categoryId: string | null
  projectId: string | null
  attendees: string[]
  receiptId: string | null
  confirmed: ReadField[]
  questions: readonly Question[]
}

/** What the content of a form depends on beside the form. */
export type FormContext = {
  /** The country of the company. Its VAT is entered by rate, the taxes of any other as printed. */
  home: string
  /** Whether the taxes at home are as printed too. A server of version 1.0 does not say it, and has rates. */
  taxMode?: TaxMode | undefined
  companyCurrency: string
  /** How what is stored is written where a person types. */
  locale: RegionalLocale
  /** The latest day that the server takes: the one that has begun somewhere on earth, where the person can be. */
  latestDay: string
  /** The day where the company is. Nothing can have been booked after it. */
  today: string
  /** The usual VAT rate of the country on that day. */
  standardRate: number | null
  /** The categories that ask who took part. */
  asksWho: ReadonlySet<string>
  /** Those of them where the policy counts the people at the table. */
  countsPeople?: ReadonlySet<string> | undefined
}

/** What the server is sent. A part that is undefined does not belong to the expense as it is now. */
export type Content = { [Key in keyof Changes]-?: Changes[Key] | undefined }

export type Problem =
  | 'webAddress'
  | 'nameTooLong'
  | 'dateInFuture'
  | 'yearUnclear'
  | 'amountTooHigh'
  | 'linesUnfinished'
  | 'linesTooHigh'
  | 'vatTooHigh'
  | 'rateTooHigh'
  | 'taxesUnfinished'
  | 'taxesTooHigh'
  | 'rateUnclear'
  | 'tipTooHigh'
  | 'twoAmounts'
  | 'nightsUnclear'
  | 'bookedInFuture'

/** The parts of the form where something can be wrong before the server is asked. */
export type Problems = Partial<
  Record<
    | 'merchant'
    | 'merchantLatin'
    | 'spentOn'
    | 'amount'
    | 'companyAmount'
    | 'lines'
    | 'taxes'
    | 'tip'
    | 'attendees'
    | 'city'
    | 'nights'
    | 'fromCity'
    | 'toCity'
    | 'bookedOn'
    | 'departsOn',
    Problem
  >
>
export type PartWithProblem = keyof Problems

/** The limits of the server. */
export const MERCHANT_LENGTH = 200
export const LABEL_LENGTH = 100
export const PERSON_LENGTH = 100
export const CITY_LENGTH = 100
const MOST_NIGHTS = 366
const HIGHEST_AMOUNT = 10_000_000_000_000

export const newLine = (key: number): LineDraft => ({ key, rate: null, gross: null, vat: 'calculated' })
export const newTax = (key: number): TaxDraft => ({ key, label: '', rate: '', amount: null })
export const nextKey = (rows: readonly { key: number }[]): number => Math.max(-1, ...rows.map(({ key }) => key)) + 1

/** The form of an expense that is not there yet: at home, in the currency of the company. */
export function blankForm(home: string, companyCurrency: string): Form {
  return {
    merchant: '',
    merchantLatin: '',
    spentOn: null,
    country: home,
    currency: companyCurrency,
    amount: null,
    charged: null,
    lines: [newLine(0)],
    taxes: [newTax(0)],
    tip: null,
    categoryId: null,
    projectId: null,
    attendees: [],
    receiptId: null,
    ...NO_FACTS,
    confirmed: [],
    questions: [],
  }
}

/** The form of an expense as the server has it. */
export function formOf(expense: Expense, context: Pick<FormContext, 'home' | 'taxMode' | 'locale'>): Form {
  const { locale } = context
  const lines = linesIn(expense, context)
  const proposed = proposedVat(
    lines.map(({ vatRate: rate, gross }) => ({ rate, gross })),
    expense.tip,
  )
  return {
    merchant: expense.merchant ?? '',
    merchantLatin: expense.merchantLatin ?? '',
    spentOn: expense.spentOn,
    country: expense.country,
    currency: expense.currency,
    amount: expense.amount,
    charged: expense.rateSource === 'card' ? expense.companyAmount : null,
    lines:
      lines.length === 0
        ? [newLine(0)]
        : lines.map(({ vatRate, gross, vat }, key) => ({
            key,
            rate: vatRate,
            gross,
            vat: vat === proposed[key] ? 'calculated' : vat,
          })),
    taxes:
      expense.taxes.length === 0
        ? [newTax(0)]
        : expense.taxes.map(({ label, rate, amount }, key) => ({
            key,
            label,
            rate: rateText(rate, locale),
            amount,
          })),
    tip: expense.tip,
    categoryId: expense.categoryId,
    projectId: expense.projectId,
    attendees: expense.attendees,
    receiptId: expense.receiptId,
    ...factsOf(expense),
    confirmed: expense.confirmedFields as ReadField[],
    questions: [],
  }
}

/** Whether the taxes of a purchase in this country are entered as printed, and not by rate. */
export const isAsPrinted = (country: string | null, { home, taxMode }: Pick<FormContext, 'home' | 'taxMode'>) =>
  keepsTaxesAsPrinted(country, { country: home, taxMode })

/**
 * The lines that the form starts with. An expense that was written down as printed before the company had rates gets
 * those that its taxes explain, for its owner to check.
 */
function linesIn({ country, amount, lines, taxes }: Expense, context: Pick<FormContext, 'home' | 'taxMode'>) {
  if (isAsPrinted(country, context)) return []
  if (taxes.length === 0) return lines
  return country === null || amount === null ? [] : (linesOfTaxes(amount, taxes) ?? [])
}

type Taxed = { rate: number | null; gross: number | null }

/**
 * The VAT of each line that the form proposes. A tip carries none: it is in the last line, which takes the rest of the
 * amount, unless a line without VAT holds it.
 */
export function proposedVat(lines: readonly Taxed[], tip: number | null): number[] {
  const isApart = tip !== null && lines.some(({ rate, gross }) => rate === 0 && gross !== null && gross >= tip)
  return lines.map(({ rate, gross }, index) => {
    const taxed = (gross ?? 0) - (index === lines.length - 1 && !isApart ? (tip ?? 0) : 0)
    return rate && taxed > 0 ? vatOf(taxed, rate).vat : 0
  })
}

/** The lines with what follows from the amount: the rest for the last one, and the VAT where nobody typed one. */
export function linesOf({ lines, amount, tip }: Form, standardRate: number | null) {
  const typed = lines.slice(0, -1).reduce((sum, { gross }) => sum + (gross ?? 0), 0)
  const whole = lines.map((line, index) => {
    const isLast = index === lines.length - 1
    const rate = line.rate === 'unclear' ? null : (line.rate ?? (lines.length === 1 ? standardRate : null))
    return { key: line.key, rate, gross: isLast ? amount && amount - typed : line.gross, isLast }
  })
  const proposed = proposedVat(whole, tip)
  return whole.map((line, index) => {
    const vat = lines[index]?.vat ?? null
    return { ...line, vat: vat === 'calculated' ? (proposed[index] ?? 0) : vat }
  })
}

const PERCENT = /^(\d{1,3})(?:[.,](\d+))?\s*%?$/

/** A rate in hundredths of a percent as a person types it, without its sign. An empty text for none. */
export const rateText = (rate: number | null, locale: RegionalLocale): string =>
  rate === null ? '' : formatNumber(rate / 100, locale, { maximumFractionDigits: 2 })

/** Reads a rate in percent into hundredths. A finer one, such as 8.875%, is `finer`: the server has no place for it. */
export function parsePercent(text: string): number | 'finer' | null {
  const [, whole, decimals = ''] = PERCENT.exec(text.trim()) ?? []
  if (whole === undefined) return null
  const fraction = decimals.replace(/0+$/, '')
  return fraction.length > 2 ? 'finer' : Number(whole + fraction.padEnd(2, '0'))
}

/** The rows of taxes in which something was typed. */
const usedTaxes = ({ taxes }: Form) =>
  taxes.filter(({ label, rate, amount }) => label.trim() !== '' || rate.trim() !== '' || amount !== null)

const taxSum = (form: Form) => usedTaxes(form).reduce((sum, { amount }) => sum + (amount ?? 0), 0)

/** Breaks a line. In a name that was pasted, it stands for a space. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu
/** What cannot be seen, but for the joiners and the variation selectors, which real names need. */
const INVISIBLE =
  /(?!\u200C|\u200D|[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}])[\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu
const NOTHING_SEEN = /^[\s\p{Default_Ignorable_Code_Point}]*$/u

/** A name as the server takes it, or null when there is nothing to see in it. */
export function textOf(typed: string): string | null {
  const name = typed.replace(BREAKS, ' ').replace(INVISIBLE, '').trim().normalize('NFC')
  return NOTHING_SEEN.test(name) ? null : name
}

/** Why the server would refuse a name. */
function nameProblem(typed: string, longest: number): Problem | null {
  const name = textOf(typed) ?? ''
  if (name.includes('://')) return 'webAddress'
  return [...name].length > longest ? 'nameTooLong' : null
}

/** Whether a day has a year that a receipt can have. One that is still being typed, or has two digits, starts with zeros. */
export const hasLikelyYear = (day: string): boolean => /^2\d{3}-/.test(day)

/** Those who took part, where the category asks for them. Nobody sees them under another one. */
const namedPeople = ({ categoryId, attendees }: Form, { asksWho }: FormContext): readonly string[] =>
  categoryId !== null && asksWho.has(categoryId) ? attendees : []

/** Reads a number of nights as a person types it. Null for an empty text. */
export function parseNights(text: string): Form['nights'] {
  if (text.trim() === '') return null
  const nights = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0
  return nights >= 1 && nights <= MOST_NIGHTS ? nights : 'unclear'
}

/** What does not fit together or what the server would refuse, by the part of the form where it is corrected. */
export function problemsOf(form: Form, context: FormContext): Problems {
  const { spentOn, amount, tip, bookedOn, departsOn } = form
  const yearOf = (day: string | null) => (day === null || hasLikelyYear(day) ? null : 'yearUnclear')
  const asks = (part: Question['part']) => (form.questions.some((one) => one.part === part) ? 'twoAmounts' : null)
  const names = {
    merchant: nameProblem(form.merchant, MERCHANT_LENGTH),
    merchantLatin: isOtherScript(form.merchant) ? nameProblem(form.merchantLatin, MERCHANT_LENGTH) : null,
    attendees: firstOf(namedPeople(form, context).map((person) => nameProblem(person, PERSON_LENGTH))),
  }
  const found: Record<PartWithProblem, Problem | null> = {
    ...names,
    spentOn: yearOf(spentOn) ?? (spentOn !== null && spentOn > context.latestDay ? 'dateInFuture' : null),
    city: nameProblem(form.city, CITY_LENGTH),
    nights: form.nights === 'unclear' ? 'nightsUnclear' : null,
    fromCity: nameProblem(form.fromCity, CITY_LENGTH),
    toCity: nameProblem(form.toCity, CITY_LENGTH),
    bookedOn: yearOf(bookedOn) ?? (bookedOn !== null && bookedOn > context.today ? 'bookedInFuture' : null),
    departsOn: yearOf(departsOn),
    amount: asks('amount') ?? (amount !== null && amount > HIGHEST_AMOUNT ? 'amountTooHigh' : null),
    companyAmount: asks('companyAmount'),
    tip: asks('tip') ?? (amount !== null && tip !== null && tip > amount ? 'tipTooHigh' : null),
    ...(isAsPrinted(form.country, context)
      ? { lines: null, taxes: asks('taxes') ?? taxesProblem(form) }
      : { lines: asks('lines') ?? linesProblem(form, context), taxes: null }),
  }
  return Object.fromEntries(Object.entries(found).filter(([, problem]) => problem !== null))
}

const firstOf = (problems: readonly (Problem | null)[]) => problems.find((problem) => problem !== null) ?? null

function taxesProblem(form: Form): Problem | null {
  const taxes = usedTaxes(form)
  if (form.amount !== null && taxSum(form) > form.amount) return 'taxesTooHigh'
  const inNames = firstOf(taxes.map(({ label }) => nameProblem(label, LABEL_LENGTH)))
  if (inNames) return inNames
  if (taxes.some(({ rate }) => rate.trim() !== '' && parsePercent(rate) === null)) return 'rateUnclear'
  return taxes.some(({ label, amount }) => textOf(label) === null || amount === null) ? 'taxesUnfinished' : null
}

function linesProblem(form: Form, { home, standardRate }: FormContext): Problem | null {
  const lines = linesOf(form, standardRate)
  if (lines.some(({ rate }) => rate !== null && rate > highestRate(home))) return 'rateTooHigh'
  if (!form.amount) return null
  if (lines.some(({ gross, isLast }) => isLast && gross !== null && gross < 1)) return 'linesTooHigh'
  if (lines.some(({ gross, vat }) => gross !== null && vat !== null && vat > gross)) return 'vatTooHigh'
  return lines.some(({ rate, gross }) => rate === null || !gross) ? 'linesUnfinished' : null
}

/** The parts in which something was typed that `contentOf` leaves out, so that the server does not have it. */
export function leftOut(form: Form, context: FormContext): PartWithProblem[] {
  const parts = new Set(Object.keys(problemsOf(form, context)) as PartWithProblem[])
  const [first, ...others] = form.lines
  const isProposal =
    others.length === 0 && first?.vat === 'calculated' && [null, context.standardRate].includes(first.rate as number)
  if (isProposal) parts.delete('lines')
  // The VAT is about an amount, and an amount is about a currency.
  else if (!form.amount && !isAsPrinted(form.country, context)) parts.add('lines')
  if (form.amount && form.currency === null) parts.add('amount')
  return [...parts]
}

const sumOf = (amounts: readonly number[]) => amounts.reduce((sum, amount) => sum + amount, 0)

/**
 * What to save. A part that does not fit yet, or that the server would refuse, is left out: `problemsOf` says why, and
 * `leftOut` that it is not saved. What the server holds of such a part (`held`) stays there while it still fits.
 */
export function contentOf(form: Form, context: FormContext, held: Content | null = null): Content {
  const { companyCurrency, standardRate } = context
  const problems = problemsOf(form, context)
  const asPrinted = isAsPrinted(form.country, context)
  const amount = form.currency === null || problems.amount ? null : form.amount || null
  // An amount is a number of the smallest unit, which another currency does not share.
  const heldPaid = amount !== null && held?.currency === form.currency ? held : null
  const heldLines = heldPaid?.lines ?? []
  const heldTaxes = heldPaid?.taxes ?? []
  const lines = () => {
    if (amount === null) return []
    if (problems.lines) return sumOf(heldLines.map(({ gross }) => gross)) === amount ? heldLines : []
    const whole = linesOf(form, standardRate)
    const proposed = proposedVat(whole, form.tip)
    return whole.map(({ rate, gross, vat }, index) => ({
      vatRate: rate ?? 0,
      gross: gross ?? 0,
      vat: vat ?? proposed[index] ?? 0,
    }))
  }
  const taxes = () => {
    if (problems.taxes === 'taxesTooHigh' || problems.taxes === 'twoAmounts') {
      return sumOf(heldTaxes.map((tax) => tax.amount)) <= (amount ?? 0) ? heldTaxes : []
    }
    return usedTaxes(form).flatMap(({ label, rate, amount }) => {
      const percent = parsePercent(rate)
      const name = nameProblem(label, LABEL_LENGTH) ? null : textOf(label)
      return name === null || amount === null
        ? []
        : [{ label: name, rate: typeof percent === 'number' ? percent : null, amount }]
    })
  }
  const heldTip = heldPaid?.tip ?? null
  /** A city and its number, which means nothing without the name. */
  const city = <Name extends 'city' | 'fromCity' | 'toCity', Id extends `${Name}Id`>(name: Name, id: Id) => {
    const typed = problems[name] ? null : textOf(form[name])
    return { [name]: typed, [id]: typed && form[id] } as Record<Name, string | null> & Record<Id, number | null>
  }
  // Nobody is named without knowing it.
  const attendees = namedPeople(form, context).flatMap((person) =>
    nameProblem(person, PERSON_LENGTH) ? [] : (textOf(person) ?? []),
  )
  return {
    merchant: problems.merchant ? (held?.merchant ?? null) : textOf(form.merchant),
    merchantLatin: !isOtherScript(form.merchant)
      ? null
      : problems.merchantLatin
        ? (held?.merchantLatin ?? null)
        : textOf(form.merchantLatin),
    spentOn: problems.spentOn ? (held?.spentOn ?? null) : form.spentOn,
    country: form.country,
    currency: form.currency,
    amount,
    chargedAmount:
      form.currency === companyCurrency
        ? undefined
        : problems.companyAmount
          ? (heldPaid?.chargedAmount ?? null)
          : form.charged || null,
    tip: !problems.tip ? form.tip : heldTip !== null && heldTip <= (amount ?? 0) ? heldTip : null,
    lines: asPrinted ? undefined : lines(),
    taxes: asPrinted ? taxes() : undefined,
    categoryId: form.categoryId,
    projectId: form.projectId,
    attendees,
    receiptId: form.receiptId,
    people: peopleAt(attendees, form, context, held),
    meal: form.meal,
    nights: form.nights === 'unclear' ? (held?.nights ?? null) : form.nights,
    ...city('city', 'cityId'),
    travelsBy: form.travelsBy,
    ...city('fromCity', 'fromCityId'),
    ...city('toCity', 'toCityId'),
    bookedOn: problems.bookedOn ? (held?.bookedOn ?? null) : form.bookedOn,
    departsOn: problems.departsOn ? (held?.departsOn ?? null) : form.departsOn,
    confirmedFields: form.confirmed,
  }
}

/**
 * How many were at the table, where the policy counts them: those who are named. A number that the server has from
 * elsewhere stays for as long as the names beside it do.
 */
function peopleAt(names: readonly string[], form: Form, context: FormContext, held: Content | null) {
  if (form.categoryId === null || !context.countsPeople?.has(form.categoryId)) return undefined
  const isAsHeld = JSON.stringify(held?.attendees) === JSON.stringify(names)
  return (isAsHeld ? held?.people : null) ?? (names.length || null)
}

/** The form once one of its fields begins to ask, or no longer does. */
export const asking =
  (part: Question['part'], field: string, isAsking: boolean) =>
  ({ questions }: Form): Pick<Form, 'questions'> => {
    const others = questions.filter((one) => one.part !== part || one.field !== field)
    return { questions: isAsking ? [...others, { part, field }] : others }
  }

/** Whether a name has letters that whoever approves may not be able to read. */
export const isOtherScript = (name: string): boolean => /(?!\p{Script=Latin})\p{L}/u.test(name)

/** Amounts go with their currency: when it changes, the server wants them all again. */
const AMOUNTS = ['amount', 'tip', 'lines', 'taxes'] as const

/** Before the server has an expense, it has said nothing for the policy, and that is no news. */
const FACTS: ReadonlySet<keyof Content> = new Set([
  ...(['meal', 'people', 'nights', 'travelsBy', 'bookedOn', 'departsOn'] as const),
  ...CITY_PAIRS.flat(),
])

/** What to send so that the server has `to` instead of `from`. */
export function changesBetween(from: Content, to: Content): Changes {
  const keys = (Object.keys(to) as (keyof Content)[]).filter(
    (key) => to[key] !== undefined && JSON.stringify(valueIn(from, key)) !== JSON.stringify(to[key]),
  )
  const sent = new Set<keyof Content>([
    ...keys,
    ...(keys.includes('currency') ? AMOUNTS : []),
    ...CITY_PAIRS.filter((pair) => pair.some((key) => keys.includes(key))).flat(),
  ])
  return Object.fromEntries([...sent].filter((key) => to[key] !== undefined).map((key) => [key, to[key]]))
}

const valueIn = (content: Content, key: keyof Content) => (FACTS.has(key) ? (content[key] ?? null) : content[key])

export const isSame = (from: Content, to: Content): boolean => Object.keys(changesBetween(from, to)).length === 0
