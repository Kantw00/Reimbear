import { bookLines, vatOf } from '@reimbear/core'
import { buildCsv, buildFec, type CsvFormat, type Entry, entriesOf, isFrenchAccount } from '@reimbear/exports'
import { claimsBack, type Draft, shareOf } from './draft.ts'

/** Stands where an account is missing. No export is ever written with it: this is only the example of the page. */
export const MISSING = '…'

/** What the examples cost, in the smallest unit of the currency. */
const AMOUNTS = [6250, 18_900, 4990]

export type Example = { row: Draft['rows'][number]; gross: number }

/** One expense in each of the first three categories. */
export const examplesOf = ({ rows }: Draft): Example[] =>
  AMOUNTS.flatMap((gross, index) => {
    const row = rows[index]
    return row ? [{ row, gross }] : []
  })

type Around = {
  currency: string
  /** The usual VAT rate, in hundredths of a percent. Null where taxes are kept as printed, without a rate. */
  vatRate: number | null
  today: string
  person: { id: string; name: string }
}

const orMissing = (text: string) => text.trim() || MISSING

/** Books an example as the server books an expense that was reviewed today. */
export function entryOf({ row, gross }: Example, draft: Draft, { currency, vatRate, today, person }: Around): Entry {
  const { vat } = vatOf(gross, vatRate ?? 0)
  const recoveryPercent = claimsBack(draft) ? (shareOf(row) ?? 0) : 0
  const [booked] = bookLines({ amount: gross, companyAmount: gross, lines: [{ gross, vat, recoveryPercent }] })
  const recoverable = booked?.recoverable ?? 0
  const cost = {
    account: orMissing(row.account),
    accountName: orMissing(row.accountName),
    vatRate,
    project: null,
    vatAccount: null,
    vatAccountName: null,
  }
  const recovered = {
    ...cost,
    net: gross - vat,
    vat: recoverable,
    vatAccount: orMissing(row.vatAccount),
    vatAccountName: orMissing(row.vatName),
  }
  const [entry] = entriesOf(
    [
      {
        id: row.id,
        reportId: row.id,
        date: today,
        reviewedOn: today,
        employee: { ...person, account: orMissing(draft.texts.employeesAccount) },
        text: row.name,
        receiptRef: '1',
        lines:
          recoverable === 0
            ? [{ ...cost, net: gross - vat, vat }]
            : // What is not recovered of the VAT is a part of the cost.
              [recovered, ...(recoverable === vat ? [] : [{ ...cost, net: 0, vat: vat - recoverable }])],
        original: null,
      },
    ],
    {
      journal: orMissing(draft.texts.journal),
      journalName: orMissing(draft.texts.journalName),
      firstNumber: 1,
      employeesAccountName: orMissing(draft.texts.employeesAccountName),
      currency,
    },
  )
  if (!entry) throw new Error('The example was not booked')
  return entry
}

/** The lines of the real file, by the code that writes the exports. */
export function csvText(entry: Entry, format: CsvFormat): string {
  return new TextDecoder(format.encoding === 'windows-1252' ? 'windows-1252' : 'utf-8').decode(
    buildCsv([entry], format),
  )
}

/** The same for a FEC, or null while an account is not one that it can name. */
export function fecText(entry: Entry): string | null {
  if (!entry.lines.every(({ account }) => isFrenchAccount(account))) return null
  return new TextDecoder().decode(buildFec([entry], { validatedOn: entry.date }))
}
