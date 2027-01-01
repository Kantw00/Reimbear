import { isCurrencyCode, minorDigits, plainMerchant } from '@reimbear/core'
import { cityById, mainCountryOf } from '@reimbear/places'
import type { KeptReading, ReadCity, ReadFacts } from '@reimbear/reading'
import { canMean, cityOf, type Place, placeOf } from '../expenses/facts.ts'
import type { ChangedField, ExpenseFlag, Finding, FullExpense } from '../reports/shapes.ts'

/** A field of an expense beside what was read. `sent` is null while the person has not filled it in. */
type Compared = {
  field: ChangedField['field']
  /** Its name in a reading, which is also the one that the person confirms. Null for one that is never doubted. */
  name: 'merchant' | 'country' | 'date' | 'total' | 'currency' | 'taxes' | null
  read: string | null
  sent: string | null
}

/**
 * What whoever approves an expense is told of its reading: the fields that the person changed, those that they confirmed
 * although the reading doubted them, and those where nothing was read. An expense whose receipt was not read at all is
 * typed by hand as a whole, and no field is named. Where receipts are not read, that is every expense, and says nothing:
 * no one could be approved together with others any more. A form starts with the country and the currency of the company,
 * so these two alone are nothing that anyone typed. `home` is the country whose taxes are in the lines, by rate: that of
 * the company, or null when it keeps them as printed. `usedFacts` are the facts by which a rule of the policy judges
 * this expense: a change of any other one is nobody's business. One that was read and that the expense no longer says is
 * a change too, with an empty `sent`: otherwise a rule could be passed by emptying a field.
 */
export function readingFindings(
  full: FullExpense,
  home: string | null,
  areReceiptsRead: boolean,
  usedFacts: readonly (keyof ReadFacts)[] = [],
): Finding[] {
  const { row, reading } = full
  if (row.receiptId === null) return []
  const isStarted = [row.merchant, row.merchantLatin, row.spentOn, row.amount].some((value) => value !== null)
  if (!reading) return areReceiptsRead && isStarted ? [flag('typed-by-hand')] : []

  const changed: ChangedField[] = []
  const confirmed: ChangedField[] = []
  const typed: ChangedField[] = []
  for (const { field, name, read, sent } of compare(full, reading, home)) {
    if (sent === null) continue
    if (read === null) {
      // Without taxes there is nothing that anyone typed.
      if (sent !== '') typed.push({ field, read, sent })
    } else if (!isSame(field, read, sent)) changed.push({ field, read, sent })
    else if (name !== null && !reading[name].certain && row.confirmedFields.includes(name))
      confirmed.push({ field, read, sent })
  }
  // Only a hotel has nights. A restaurant often prints no city, and there the person was asked for it.
  const isHotel = usedFacts.includes('nights')
  for (const { field, read, sent, isSame, certain } of compareFacts(full, reading, usedFacts)) {
    if (read === null) {
      if (sent !== null && isHotel && ON_EVERY_BILL.has(field)) typed.push({ field, read, sent })
    } else if (sent === null) {
      if (isStarted) changed.push({ field, read, sent: '' })
    } else if (!isSame) changed.push({ field, read, sent })
    else if (!certain && row.confirmedFields.includes(field)) confirmed.push({ field, read, sent })
  }
  return [
    ...(changed.length > 0 ? [flag('differs-from-reading', changed)] : []),
    ...(confirmed.length > 0 ? [flag('doubted-by-reading', confirmed)] : []),
    ...(isStarted && typed.length > 0 ? [flag('typed-by-hand', typed)] : []),
  ]
}

const flag = (kind: ExpenseFlag, fields?: ChangedField[]): Finding => ({
  kind,
  level: 'warn',
  rule: null,
  ...(fields && { detail: { fields } }),
  otherExpenseId: null,
  explanation: null,
})

function compare(full: FullExpense, reading: KeptReading, home: string | null): Compared[] {
  const { row } = full
  const { currency } = reading
  return [
    { field: 'merchant', name: 'merchant', read: oneLine(reading.merchant.value), sent: oneLine(row.merchant) },
    // The accounts and whoever does not read the script of the receipt go by this name.
    {
      field: 'merchantLatin',
      name: null,
      read: oneLine(reading.merchantLatin),
      sent: oneLine(row.merchantLatin),
    },
    { field: 'country', name: 'country', read: reading.country.value, sent: row.country },
    { field: 'spentOn', name: 'date', read: reading.date.value, sent: row.spentOn },
    { field: 'currency', name: 'currency', read: currency.value, sent: row.currency },
    {
      field: 'amount',
      name: 'total',
      read: decimalText(reading.total.value, currency.value),
      sent: decimalText(row.amount, row.currency),
    },
    { field: 'taxes', name: 'taxes', read: taxText(reading.taxes.value, currency.value), sent: sentTaxes(full, home) },
  ]
}

/**
 * A bill of a hotel prints both, and the limit goes by them, so one that was typed is told like any other field. The
 * other facts are often on no receipt, and the person was asked for them: no answer to that is held against anybody.
 */
const ON_EVERY_BILL: ReadonlySet<keyof ReadFacts> = new Set(['city', 'nights'])

type ComparedFact = {
  field: keyof ReadFacts
  read: string | null
  sent: string | null
  isSame: boolean
  /** Whether the reading was sure of it. One that matches can still have been doubted. */
  certain: boolean
}

/** What the person says for the policy beside what was read. A reading from before there were policies is silent. */
function compareFacts(full: FullExpense, { facts }: KeptReading, used: readonly (keyof ReadFacts)[]): ComparedFact[] {
  if (facts === undefined) return []
  const { row } = full
  return used.map((field) => {
    const certain = facts[field]?.certain ?? false
    if (field === 'city' || field === 'fromCity' || field === 'toCity') {
      const sent = { name: row[field], id: row[`${field}Id`] }
      return { field, certain, ...compareCity(facts[field]?.value ?? null, sent, placeSent(full, field)) }
    }
    const [read, sent] = [textOf(facts[field]?.value), textOf(row[field])]
    return { field, certain, read, sent, isSame: read === sent }
  })
}

const textOf = (value: string | number | null | undefined) => (value == null ? null : String(value))

type SentCity = { name: string | null; id: number | null }
/** The city of the list that was sent, or null when the list has none, and the countries that it can be in. */
type SentPlace = Pick<Place, 'city' | 'country'> & Partial<Pick<Place, 'alsoPossible'>>

/** The limit goes by the place of a stay or a meal. A journey can go anywhere, so a name alone says no country there. */
function placeSent(full: FullExpense, field: 'city' | 'fromCity' | 'toCity'): SentPlace {
  if (field === 'city') return placeOf(full)
  const id = full.row[`${field}Id`]
  const city = cityOf({ name: full.row[field], id })
  return { city, country: id === null ? null : (city?.country ?? null) }
}

function compareCity(read: ReadCity | null, { name, id }: SentCity, place: SentPlace) {
  if (read === null || name === null) return { read: read?.name ?? null, sent: name, isSame: false }
  const isSame = isSameCity(read, { name, id }, place)
  if (isSame || plainMerchant(read.name) !== plainMerchant(name)) return { read: read.name, sent: name, isSame }
  // `Halle` in place of `Halle` would tell nobody what was changed.
  const known = read.id === null ? null : cityById(read.id)
  return { read: withPlace(read.name, known ?? read), sent: withPlace(name, place.city ?? place), isSame }
}

const withPlace = (name: string, place: { region?: string | null; country?: string | null }) =>
  [name, place.region, place.country].filter(Boolean).join(', ')

/**
 * A city has a name in each language, and one number. Of a name that was read and that the list does not know, or knows
 * twice, the person is asked which one it is: `Frankfurt am Main` is no change of a `Frankfurt` in Germany, and the
 * Halle in Belgium is one of the `Halle` there.
 */
function isSameCity(read: ReadCity, sent: { name: string; id: number | null }, place: SentPlace): boolean {
  const { city, country, alsoPossible = [] } = place
  if (read.id !== null && city !== null) return read.id === city.id
  const countries =
    country === null ? [] : [country, mainCountryOf(country), ...alsoPossible.map((each) => each.country)]
  const isElsewhere = read.country !== undefined && country !== null && !countries.includes(read.country)
  if (isElsewhere) return false
  if (sent.id === null || city === null) return plainMerchant(read.name) === plainMerchant(sent.name)
  return canMean(read.name, Object.values(city.names))
}

/** The same amount in a currency with other decimals is the same number: only the currency was changed. */
function isSame(field: ChangedField['field'], read: string, sent: string): boolean {
  if (field !== 'amount' && field !== 'taxes') return read === sent
  const short = (text: string) => text.replace(/(\.\d*?)0+(?=,|$)/g, '$1').replace(/\.(?=,|$)/g, '')
  return short(read) === short(sent)
}

/** A name as a person types it: a receipt can print it on two lines. */
function oneLine(name: string | null): string | null {
  return name === null ? null : name.normalize('NFC').replace(/\s+/g, ' ').trim()
}

/** 4650 centimes are `46.50`. A currency that is not known has two decimals, as in a reading. */
function decimalText(amount: number | null, currency: string | null): string | null {
  if (amount === null) return null
  const digits = currency !== null && isCurrencyCode(currency) ? minorDigits(currency) : 2
  const units = String(Math.abs(amount)).padStart(digits + 1, '0')
  const whole = units.slice(0, units.length - digits)
  return `${amount < 0 ? '-' : ''}${whole}${digits === 0 ? '' : `.${units.slice(-digits)}`}`
}

/** By rate, the VAT is in the lines, which a draft can lack. Elsewhere the taxes are as printed. */
function sentTaxes({ row, lines, taxes }: FullExpense, home: string | null): string | null {
  if (row.country === null || lines.length === 0) return null
  const sent = row.country === home ? lines.map(({ vatRate, vat }) => ({ rate: vatRate, amount: vat })) : taxes
  return taxText(sent, row.currency)
}

/** The tax at each rate, from the lowest: `2.6% 0.26, 8.1% 3.48`. Empty when there is none. */
function taxText(
  taxes: readonly { rate: number | null; amount: number }[] | null,
  currency: string | null,
): string | null {
  if (taxes === null) return null
  const byRate = new Map<number | null, number>()
  for (const { rate, amount } of taxes) byRate.set(rate, (byRate.get(rate) ?? 0) + amount)
  return [...byRate]
    .filter(([, amount]) => amount !== 0)
    .sort(([a], [b]) => (a ?? -1) - (b ?? -1))
    .map(([rate, amount]) => `${rate === null ? '' : `${rate / 100}% `}${decimalText(amount, currency)}`)
    .join(', ')
}
