import { isStorableRate, type PublishedRates, RatesUnreadable } from './rates.ts'

// The files of the European Central Bank, described on
// https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html
// They have one fixed form, so they are read as exactly that form. An XML parser would accept much more, and build a
// tree of a quarter of a million elements for the longest one.

const START = new RegExp(
  [
    '<\\?xml version="1\\.0" encoding="UTF-8"\\?>',
    '<gesmes:Envelope xmlns:gesmes="http://www\\.gesmes\\.org/xml/2002-08-01"' +
      ' xmlns="http://www\\.ecb\\.int/vocabulary/2002-08-01/eurofxref">',
    '<gesmes:subject>Reference rates</gesmes:subject>',
    '<gesmes:Sender>',
    '<gesmes:name>European Central Bank</gesmes:name>',
    '</gesmes:Sender>',
    '<Cube>',
    '',
  ].join('\\s*'),
  'y',
)
// The daily file has single quotes, and the longer ones double quotes.
const DAY = /<Cube time=(["'])(\d{4}-\d{2}-\d{2})\1>\s*/y
const RATE = /<Cube currency=(["'])([A-Z]{3})\1 rate=(["'])([\d.]+)\3\/>\s*/y
const DAY_END = /<\/Cube>\s*/y
const END = /<\/Cube>\s*<\/gesmes:Envelope>\s*$/y

/**
 * Reads the daily file of the European Central Bank, or one of several days, which go from the last to the first.
 * Throws `RatesUnreadable` for a file with anything unexpected in it.
 */
export function parseEcb(xml: string): PublishedRates[] {
  let position = 0
  const unreadable = () => new RatesUnreadable(`The file of the ECB is not as expected at character ${position}`)
  /** Reads what comes next, if it has this form. */
  const next = (form: RegExp): RegExpExecArray | null => {
    form.lastIndex = position
    const found = form.exec(xml)
    if (found) position = form.lastIndex
    return found
  }

  if (!next(START)) throw unreadable()
  const published: PublishedRates[] = []
  for (let found = next(DAY); found; found = next(DAY)) {
    const day = found[2] ?? ''
    const previous = published.at(-1)
    if (!isDay(day) || (previous && day >= previous.day)) throw unreadable()
    const rates = new Map<string, string>()
    for (let rate = next(RATE); rate; rate = next(RATE)) {
      const [currency = '', perEuro = ''] = [rate[2], rate[4]]
      if (currency === 'EUR' || rates.has(currency) || !isStorableRate(perEuro)) throw unreadable()
      rates.set(currency, perEuro)
    }
    if (rates.size === 0 || !next(DAY_END)) throw unreadable()
    published.push({ day, rates: [...rates].map(([currency, perEuro]) => ({ currency, perEuro })) })
  }
  if (published.length === 0 || !next(END)) throw unreadable()
  return published
}

function isDay(text: string): boolean {
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}
