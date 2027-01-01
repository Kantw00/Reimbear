import { isAnyCountry, isCountry, isCurrencyCode, minorDigits, TRAVELS_BY } from '@reimbear/core'
import { z } from 'zod'
import {
  EXPENSE_KINDS,
  type Field,
  type Journey,
  type ReadPlace,
  type ReceiptFields,
  type Stay,
  type Tax,
} from './types.ts'

const MOST_TAXES = 10
// The longest English name in our list of cities has 40 letters, and the code of its country takes four places.
const LONGEST = { name: 200, date: 60, label: 60, place: 44 } as const
const MOST_NIGHTS = 366

const field = <T extends z.ZodType>(value: T) => z.strictObject({ value: value.nullable(), certain: z.boolean() })

// Amounts travel as decimal texts, exactly as printed. The conversion to the smallest unit is ours: a model that
// multiplies by 100 can be wrong, and a JSON number would pass through floating point.
const decimal = z.string().regex(/^-?\d{1,11}(\.\d{1,4})?$/)
// A rate can be finer than what we keep, such as the 8.875% of New York. That must not cost the whole reading.
const percent = z.string().regex(/^-?\d{1,3}(\.\d{1,9})?$/)
const countryCode = z.string().regex(/^[A-Z]{2}$/)
const currencyCode = z.string().regex(/^[A-Z]{3}$/)
const languageCode = z.string().regex(/^[a-z]{2}$/)

/**
 * The form of the provider's answer. It is the same for every company, so that the provider prepares it only once. Its
 * limits also bound the length of an answer: see `MAX_ANSWER_TOKENS`. The provider writes the fields in this order, and
 * the country comes first because the currency, the date and the notation of the numbers depend on it.
 */
export const answerSchema = z.strictObject({
  is_receipt: z.boolean(),
  country: field(countryCode),
  merchant: field(z.string().max(LONGEST.name)),
  merchant_latin: z.string().max(LONGEST.name).nullable(),
  date_printed: z.string().max(LONGEST.date).nullable(),
  date: field(z.iso.date()),
  month_day: z
    .string()
    .regex(/^\d{2}-\d{2}$/)
    .nullable(),
  currency: field(currencyCode),
  total: field(decimal),
  taxes: field(
    z
      .array(z.strictObject({ label: z.string().max(LONGEST.label), rate: percent.nullable(), amount: decimal }))
      .max(MOST_TAXES),
  ),
  tip: field(decimal),
  kind: field(z.enum(EXPENSE_KINDS)),
  language: languageCode.nullable(),
  // No union from here on: the provider takes 16 fields that can be of two types, and 13 are above. An empty text and a
  // zero say that the document does not show it.
  time: z.string().max(5),
  stay: z.strictObject({
    city: z.string().max(LONGEST.place),
    nights: z.int().min(0).max(MOST_NIGHTS),
    certain: z.boolean(),
  }),
  journey: z.strictObject({
    by: z.enum(['none', ...TRAVELS_BY]),
    from: z.string().max(LONGEST.place),
    to: z.string().max(LONGEST.place),
    departure: z.string().max(10),
    booked: z.string().max(10),
    certain: z.boolean(),
  }),
})

/** A field that has to be there: without it, or in another form, there is nothing to propose. */
const core = <T extends z.ZodType>(value: T) => z.object({ value: value.nullable(), certain: z.boolean() })
/** A field that is worth less than the whole reading: in another form it has no value, and the rest stays. */
const beside = <T extends z.ZodType>(value: T) => core(value).nullable().catch(null)
/** The same for what has no union: it is then as empty as if the document did not show it. */
const plainText = z.string().catch('')
const plainCertain = z.boolean().catch(false)
const NO_STAY = { city: '', nights: 0, certain: false }
const NO_JOURNEY = { by: 'none', from: '', to: '', departure: '', booked: '', certain: false } as const

/**
 * What we take of an answer. The company has paid for it, and the provider does not promise every limit of the schema,
 * so only the core has to be right: the merchant, the day, the currency and the total. Fields that nobody asked for go.
 */
const acceptedSchema = z.object({
  is_receipt: z.boolean(),
  country: beside(countryCode),
  merchant: core(z.string()),
  merchant_latin: z.string().nullable().catch(null),
  date_printed: z.string().nullable().catch(null),
  date: core(z.iso.date()),
  month_day: z.string().nullable().catch(null),
  currency: core(currencyCode),
  total: core(decimal),
  taxes: beside(
    // A rate that is missing or cannot be read is not the same as `null`, which says that none is printed.
    z.array(z.object({ label: z.string(), rate: percent.nullish().catch(undefined), amount: decimal })),
  ),
  tip: beside(decimal),
  kind: beside(z.enum(EXPENSE_KINDS)),
  language: languageCode.nullable().catch(null),
  time: plainText,
  stay: z.object({ city: plainText, nights: z.number().catch(0), certain: plainCertain }).catch(NO_STAY),
  journey: z
    .object({
      by: z.enum(['none', ...TRAVELS_BY]).catch('none'),
      from: plainText,
      to: plainText,
      departure: plainText,
      booked: plainText,
      certain: plainCertain,
    })
    .catch(NO_JOURNEY),
})
type Accepted = z.infer<typeof acceptedSchema>

type AcceptedTax = { label: string; rate?: string | null | undefined; amount: string }

const NO_VALUE = { value: null, certain: false } as const

/** Checks an answer of the provider and converts it. Returns `null` when its core is missing or broken. */
export function parseAnswer(text: string): { isReceipt: boolean; fields: ReceiptFields } | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const { success, data: answer } = acceptedSchema.safeParse(json)
  if (!success) return null

  const { value: currency } = answer.currency
  const country = answer.country ?? NO_VALUE
  const taxLines = answer.taxes ?? NO_VALUE
  const tip = answer.tip ?? NO_VALUE
  const kind = answer.kind ?? NO_VALUE

  const isKnown = currency !== null && isCurrencyCode(currency)
  // Without its currency, nobody knows what the smallest unit of an amount is. Most have a hundredth, and it is
  // doubted.
  const decimals = isKnown ? minorDigits(currency) : 2
  const amount = <T>(value: T | null, certain: boolean) => toField(value, certain && isKnown)
  // No country that we have rules for has a rate that we cannot keep, so there it was misread. Elsewhere it is usual.
  const hasFineRates = isAnyCountry(country.value) && !isCountry(country.value)
  const taxes = toTaxes(taxLines.value, decimals, hasFineRates)
  const monthDay = answer.date.value === null ? toMonthDay(answer.month_day) : null
  const time = toTime(answer.time)
  const stay = toStay(answer.stay)
  const journey = toJourney(answer.journey)

  return {
    isReceipt: answer.is_receipt,
    fields: {
      merchant: toName(answer.merchant),
      merchantLatin: toLatinName(answer.merchant.value, cut(answer.merchant_latin, LONGEST.name)),
      country: toField(country.value, country.certain),
      date: toField(answer.date.value, answer.date.certain),
      datePrinted: cut(answer.date_printed, LONGEST.date),
      ...(monthDay !== null && { monthDay }),
      total: amount(toUnits(answer.total.value, decimals), answer.total.certain),
      currency: toField(currency, answer.currency.certain),
      taxes: amount(taxes.value, taxes.certain && taxLines.certain),
      tip: amount(toUnits(tip.value, decimals), tip.certain),
      kind: toField(kind.value, kind.certain),
      language: answer.language,
      ...(time !== null && { time }),
      ...(stay !== null && { stay }),
      ...(journey !== null && { journey }),
    },
  }
}

function toField<T>(value: T | null, certain: boolean): Field<T> {
  return { value, certain: certain && value !== null }
}

/** A name that is too long is cut, and doubted: no shop is called like that. */
function toName({ value, certain }: Field<string>): Field<string> {
  const name = cut(value, LONGEST.name)
  return toField(name, certain && name === value)
}

/** Keeps a day that some year has: 2000 was a leap year. */
function toMonthDay(text: string | null): string | null {
  return z.iso.date().safeParse(`2000-${text}`).success ? text : null
}

/** `9:05` is `09:05`, and the seconds say nothing. */
function toTime(text: string): string | null {
  const [, hours = '', minutes] = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(text.trim()) ?? []
  return minutes === undefined ? null : `${hours.padStart(2, '0')}:${minutes}`
}

/** What is there and cannot be true has no value, and makes the rest of the stay doubtful. */
function toStay({ city: text, nights: count, certain }: Accepted['stay']): Stay | null {
  const city = toPlace(text)
  const nights = Number.isInteger(count) && count >= 1 && count <= MOST_NIGHTS ? count : null
  if (city === null && nights === null) return null
  return { city, nights, certain: certain && (nights !== null || count === 0) }
}

function toJourney({ by, from, to, departure, booked, certain }: Accepted['journey']): Journey | null {
  if (by === 'none') return null
  const [departsOn, bookedOn] = [toDay(departure), toDay(booked)]
  const isMisread = [
    [departure, departsOn],
    [booked, bookedOn],
  ].some(([text, day]) => text !== '' && day === null)
  return { by, from: toPlace(from), to: toPlace(to), departsOn, bookedOn, certain: certain && !isMisread }
}

/** A day in this century or the last one. */
const toDay = (text: string): string | null =>
  /^(19|20)/.test(text) && z.iso.date().safeParse(text).success ? text : null

/** `Geneva, CH` is the city and its country. */
function toPlace(text: string): ReadPlace | null {
  const [, name = text, country] = /^(.*\S)\s*,\s*([A-Z]{2})$/.exec(text.trim()) ?? []
  const short = cut(name.trim(), LONGEST.place)
  return short === '' ? null : { name: short, country: isAnyCountry(country) ? country : null }
}

/** The start of a text, without half of a character that takes two places. */
function cut<T extends string | null>(text: T, length: number): T | string {
  if (text === null || text.length <= length) return text
  return text.slice(0, length).replace(/[\ud800-\udbff]$/, '')
}

/**
 * A rate that cannot be read leaves a doubt, and so does one that is finer than what we keep where no tax has such a
 * rate. The amount beside it stays: it is what the accounts need.
 */
function toTaxes(lines: AcceptedTax[] | null, decimals: number, hasFineRates: boolean) {
  const taxes: Tax[] = []
  let certain = lines !== null && lines.length <= MOST_TAXES
  for (const { label, rate: percentage, amount: text } of lines?.slice(0, MOST_TAXES) ?? []) {
    const amount = toUnits(text, decimals)
    if (amount === null) return { value: null, certain: false }
    const rate = toUnits(percentage ?? null, 2)
    if (rate === null && percentage !== null && !(hasFineRates && percentage !== undefined)) certain = false
    taxes.push({ label: cut(label, LONGEST.label), rate, amount })
  }
  return { value: lines && taxes, certain }
}

const OTHER_SCRIPT = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u

/** Keeps the Latin name only where it says something more, and only if it is in Latin letters indeed. */
function toLatinName(printed: string | null, latin: string | null): string | null {
  if (printed === null || latin === null) return null
  return OTHER_SCRIPT.test(printed) && !OTHER_SCRIPT.test(latin) ? latin : null
}

/** `'12.5'` with two decimals is 1250. A text with more decimals than that was misread: it has no value. */
function toUnits(text: string | null, decimals: number): number | null {
  if (text === null) return null
  const [whole = '', fraction = ''] = text.split('.')
  if (/[1-9]/.test(fraction.slice(decimals))) return null
  // The sum turns the -0 of a text such as '-0.00' into 0.
  return Number(whole + fraction.slice(0, decimals).padEnd(decimals, '0')) + 0
}
