import { isStorableRate, type PublishedRates, RatesUnreadable } from './rates.ts'

/**
 * Names in the file that are not the code of ISO 4217. The file says of the only one: "ZIG is a currency used locally
 * while the official ISO code is ZWG. The rate for ZIG and ZWG is the same."
 */
export const RENAMED: Readonly<Record<string, string>> = { ZIG: 'ZWG' }

/** A decimal with at most this many digits goes through a number of JavaScript and back without a change. */
const EXACT_DIGITS = 15

/**
 * Reads the monthly accounting rates of the European Commission, described on
 * https://commission.europa.eu/funding-tenders/procedures-guidelines-tenders/information-contractors-and-beneficiaries/exchange-rate-inforeuro_en
 * `month` is the one that was asked for, as `YYYY-MM`: the file does not name it. A currency without a rate that month
 * is left out, and so is one whose rate cannot be kept digit for digit: in some months, a currency in hyperinflation has
 * one of seventeen digits. Throws `RatesUnreadable` for a file with anything unexpected in what is read of it.
 */
export function parseInforEuro(json: string, month: string): PublishedRates[] {
  const values = new Map<string, number>()
  for (const [index, row] of rowsOf(json).entries()) {
    const unreadable = () => new RatesUnreadable(`Row ${index + 1} of the rates of ${month} is not as expected`)
    if (typeof row !== 'object' || row === null) throw unreadable()
    const { isoA3Code: name, value } = row as { isoA3Code?: unknown; value?: unknown }
    if (typeof name !== 'string' || !/^[A-Z]{3}$/.test(name)) throw unreadable()
    const currency = RENAMED[name] ?? name
    if (value === null) continue
    if (typeof value !== 'number' || !(value > 0)) throw unreadable()
    if ((values.get(currency) ?? value) !== value) throw unreadable()
    // A euro that is worth anything else means that the rates are not those of the euro.
    if (currency === 'EUR' && value !== 1) throw unreadable()
    values.set(currency, value)
  }
  values.delete('EUR')
  const rates = [...values].map(([currency, value]) => ({ currency, perEuro: String(value) }))
  const kept = rates.filter(({ perEuro }) => isExact(perEuro))
  if (kept.length === 0) throw new RatesUnreadable(`The file of ${month} has no rate`)
  return [{ day: `${month}-01`, rates: kept }]
}

/** Tells whether the text of a number is the rate of the file, and one that the table can hold as it is. */
function isExact(perEuro: string): boolean {
  // Texts of numbers that are very small or very large have an exponent, which `isStorableRate` does not accept.
  return isStorableRate(perEuro) && perEuro.replace(/\D/g, '').length <= EXACT_DIGITS
}

function rowsOf(json: string): unknown[] {
  let rows: unknown
  try {
    rows = JSON.parse(json)
  } catch {
    throw new RatesUnreadable('The file of the European Commission is not JSON')
  }
  if (!Array.isArray(rows)) throw new RatesUnreadable('The file of the European Commission is not a list')
  return rows
}
