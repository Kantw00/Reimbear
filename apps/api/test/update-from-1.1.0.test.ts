import { expect, test } from 'vitest'
import { cellsOf } from './support/journey.ts'
import { updatedFrom } from './support/kept-version.ts'
import { transfersOf } from './support/payments.ts'

// Six companies as version 1.1.0 left them, each with an expense policy, with all that it answered about them: in
// Switzerland, France and Germany, and in the United States, Japan and Kuwait, for which we have no rules.
// test/fixtures/v1.1.0/SOURCE.md says how both were made. After the update they find every number as it was.

const { askedAgain, workOf, server } = updatedFrom('1.1.0', '0018_payments_anywhere.sql')

/**
 * What the answers have since 1.1.0, by where they have it, such as `/expenses/{id} .body.city`. There is nothing yet.
 * A later version writes each field that it adds here, and nothing else can differ: no answer loses a field.
 */
const NEW_FIELDS: string[] = []

test.each(['CH', 'FR', 'DE', 'US', 'JP', 'KW'])(
  'a company in %s reads after the update what it read before',
  { timeout: 300_000 },
  async (company) => {
    const { answered, gained, differs } = await askedAgain(company)
    expect(answered).toBeGreaterThan(150)
    expect(differs).toEqual([])
    expect(gained).toEqual(NEW_FIELDS)
  },
)

/** What a company writes into its books, and with what it pays. */
type GoingOn = {
  country: string
  currency: string
  encoding: 'utf-8' | 'windows-1252'
  /** The numbers of its next two entries. */
  entries: [number, number]
  /** Account, rate, debit and credit of each line. */
  booked: string[][]
  /** What the file for the bank asks for, or else these columns of the list. */
  paid: { iban: string } | { columns: string[]; cells: string[] }
}

const NATIONAL = ['Amount', 'Currency', 'Account number', 'Bank code', 'Branch code', 'Country of the bank']

// The draft is a meal of 10.81 and a night of 300.00 in a hotel, with half of its tax to come back. Kuwait has three
// decimals and Japan none, and the United States and Kuwait write no rate. The tax of the night is 300.00 x 8.1 / 108.1
// = 22.48 in Switzerland, 300.00 x 10 / 110 = 27.27 in France and in Japan, and 300.00 x 19 / 119 = 47.90 in Germany.
const GOING_ON: GoingOn[] = [
  {
    ...{ country: 'CH', currency: 'CHF', entries: [11, 12], encoding: 'utf-8' },
    booked: [
      ...[
        ['5820', '8.10', '10.00', ''],
        ['1171', '8.10', '0.81', ''],
        ['2000', '', '', '10.81'],
      ],
      ...[
        ['5820', '8.10', '277.52', ''],
        ['1171', '8.10', '11.24', ''],
        ['5820', '8.10', '11.24', ''],
        ['2000', '', '', '300.00'],
      ],
    ],
    paid: { iban: 'CH9300762011623852957' },
  },
  {
    ...{ country: 'FR', currency: 'EUR', entries: [10, 11], encoding: 'windows-1252' },
    booked: [
      ...[
        ['625700', '10,00', '9,83', ''],
        ['445660', '10,00', '0,98', ''],
        ['421000', '', '', '10,81'],
      ],
      ...[
        ['625700', '10,00', '272,73', ''],
        ['445660', '10,00', '13,64', ''],
        ['625700', '10,00', '13,63', ''],
        ['421000', '', '', '300,00'],
      ],
    ],
    paid: { iban: 'FR1420041010050500013M02606' },
  },
  {
    ...{ country: 'DE', currency: 'EUR', entries: [10, 11], encoding: 'windows-1252' },
    booked: [
      ...[
        ['5820', '19,00', '9,08', ''],
        ['1171', '19,00', '1,73', ''],
        ['2000', '', '', '10,81'],
      ],
      ...[
        ['5820', '19,00', '252,10', ''],
        ['1171', '19,00', '23,95', ''],
        ['5820', '19,00', '23,95', ''],
        ['2000', '', '', '300,00'],
      ],
    ],
    paid: { iban: 'DE02120300000000202051' },
  },
  {
    ...{ country: 'US', currency: 'USD', entries: [9, 10], encoding: 'utf-8' },
    booked: [
      ['5820', '', '10.81', ''],
      ['2000', '', '', '10.81'],
      ['5820', '', '300.00', ''],
      ['2000', '', '', '300.00'],
    ],
    paid: { columns: NATIONAL, cells: ['343.81', 'USD', "'00123456789", "'021000021", '', 'US'] },
  },
  {
    ...{ country: 'JP', currency: 'JPY', entries: [9, 10], encoding: 'utf-8' },
    booked: [
      ...[
        ['5820', '10.00', '983', ''],
        ['1171', '10.00', '98', ''],
        ['2000', '', '', '1081'],
      ],
      ...[
        ['5820', '10.00', '27273', ''],
        ['1171', '10.00', '1364', ''],
        ['5820', '10.00', '1363', ''],
        ['2000', '', '', '30000'],
      ],
    ],
    paid: { columns: NATIONAL, cells: ['34381', 'JPY', "'0123456", "'0001", "'001", 'JP'] },
  },
  {
    ...{ country: 'KW', currency: 'KWD', entries: [9, 10], encoding: 'utf-8' },
    booked: [
      ['5820', '', '1.081', ''],
      ['2000', '', '', '1.081'],
      ['5820', '', '30.000', ''],
      ['2000', '', '', '30.000'],
    ],
    paid: { columns: ['Amount', 'Currency', 'IBAN'], cells: ['34.381', 'KWD', 'KW58CBKU0000000000002345670101'] },
  },
]

/** These columns of a list of payments. Its texts hold commas, and every cell has quotes. */
function listed(list: string, names: string[]): (string | undefined)[][] {
  const [header = [], ...rows] = list
    .replace(/^\ufeff/, '')
    .trimEnd()
    .split('\r\n')
    .map((line) => line.slice(1, -1).split('","'))
  return rows.map((row) => names.map((name) => row[header.indexOf(name)]))
}

test.each(GOING_ON)(
  'and a company in $country goes on where it was, with its policy, until its people are paid',
  { timeout: 120_000 },
  async ({ country, currency, entries, encoding, booked, paid }) => {
    const { person, reportOf, exportDraft, pay, closePayments } = await workOf(country)
    const { made, file } = await exportDraft('The last room in town')
    expect(made).toMatchObject({ number: 4, firstEntry: entries[0], lastEntry: entries[1] })
    const columns = ['Account', 'VAT rate', 'Debit', 'Credit', 'Currency']
    const cells = cellsOf(new TextDecoder(encoding).decode(file), columns)
    expect(cells).toEqual(booked.map((row) => [...row, currency]))

    // The team may spend 240.00 for a night there, where everybody else may spend 220.00.
    const { expenses } = await person('Marc').must('GET', `/reports/${(await reportOf('Draft')).id}`)
    const { findings } = expenses.find(({ merchant }: { merchant: string }) => merchant === 'Pension')
    expect(findings).toContainEqual(
      expect.objectContaining({
        ...{ kind: 'policy-amount', level: 'warn', explanation: 'The last room in town' },
        rule: expect.objectContaining({ rule: 'hotels', max: 24_000, by: 'city', isOfTeam: true }),
        detail: expect.objectContaining({ policy: expect.objectContaining({ counted: 30_000, excess: 6_000 }) }),
      }),
    )

    // One report that was exported before the update, of 33.00, and this one.
    const payment = await pay('Exported', 'Draft')
    if ('iban' in paid) {
      expect(transfersOf(payment)).toMatchObject([{ iban: paid.iban, amount: '343.81' }])
      expect(payment).toContain(`<InstdAmt Ccy="${currency}">343.81</InstdAmt>`)
    } else {
      expect(listed(payment, paid.columns)).toEqual([paid.cells])
    }
    // The payment that was prepared before the update is closed like any other.
    expect(await closePayments()).toBe(2)
    for (const title of ['Draft', 'Exported', 'Prepared']) expect((await reportOf(title)).state).toBe('reimbursed')
    expect(await person('Ada').must('GET', '/audit-events/check')).toEqual({ ok: true })
  },
)

test('the key that a company reads its receipts with can still be opened', async () => {
  const { person } = await workOf('CH')
  const keys: string[] = []
  const { deps } = server()
  const { readerFor } = deps
  deps.readerFor = (settings) => {
    keys.push(settings.apiKey)
    return { ...readerFor(settings), checkKey: async () => ({ ok: true }) }
  }
  await person('Ada').must('POST', '/reading/test')
  expect(keys).toEqual(['an-invented-key-of-the-company'])
})
