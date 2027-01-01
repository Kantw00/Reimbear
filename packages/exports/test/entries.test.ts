import { expect, test } from 'vitest'
import { buildCsv, buildFec, CSV_FORMATS, type Entry, entriesOf } from '../src/index.ts'
import { type ExpenseLine, entriesWith, expense, MEAL_LINE, OPTIONS, seededRandom } from './fixtures.ts'

/** Account, debit and credit of each line. */
function sides(entry: Entry | undefined) {
  return entry?.lines.map((line) => [line.account, line.debit, line.credit])
}

test('one rate: the net and the VAT are debited, the employee is credited with the gross amount', () => {
  expect(entriesWith()).toEqual([
    {
      number: 1,
      journal: 'NDF',
      journalName: 'Notes de frais',
      date: '2026-11-30',
      receiptDate: '2026-11-03',
      receiptRef: 'R-0001',
      text: 'Déjeuner client',
      expenseId: 'exp-1',
      reportId: 'rep-1',
      employee: { id: 'E042', name: 'Zoé Exemple' },
      currency: 'EUR',
      lines: [
        {
          kind: 'expense',
          account: '625700',
          accountName: 'Réceptions',
          debit: 4227,
          credit: 0,
          vatRate: 1000,
          project: 'P-12',
          original: null,
        },
        {
          kind: 'vat',
          account: '445660',
          accountName: 'TVA déductible',
          debit: 423,
          credit: 0,
          vatRate: 1000,
          project: null,
          original: null,
        },
        {
          kind: 'employee',
          account: '421000',
          accountName: 'Personnel - Rémunérations dues',
          debit: 0,
          credit: 4650,
          vatRate: null,
          project: null,
          original: null,
        },
      ],
    },
  ])
})

test('several rates: each line of the receipt keeps its account and its rate', () => {
  // A hotel bill: 100.00 at 10% and 20.00 at 20%, so 110.00 + 24.00 = 134.00.
  const [entry] = entriesWith({
    lines: [
      { ...MEAL_LINE, account: '625100', net: 10000, vat: 1000 },
      { ...MEAL_LINE, vatRate: 2000, net: 2000, vat: 400 },
    ],
  })
  expect(sides(entry)).toEqual([
    ['625100', 10000, 0],
    ['445660', 1000, 0],
    ['625700', 2000, 0],
    ['445660', 400, 0],
    ['421000', 0, 13400],
  ])
  expect(entry?.lines.map((line) => line.vatRate)).toEqual([1000, 1000, 2000, 2000, null])
})

test('VAT that cannot be recovered stays in the expense account', () => {
  const [entry] = entriesWith({ lines: [{ ...MEAL_LINE, vatAccount: null, vatAccountName: null }] })
  expect(sides(entry)).toEqual([
    ['625700', 4650, 0],
    ['421000', 0, 4650],
  ])
})

test('a line without VAT makes no VAT line', () => {
  const [entry] = entriesWith({ lines: [{ ...MEAL_LINE, vatRate: 0, net: 1200, vat: 0 }] })
  expect(sides(entry)).toEqual([
    ['625700', 1200, 0],
    ['421000', 0, 1200],
  ])
})

test('a foreign currency: the original amount goes with the gross amount, signed like its side', () => {
  const [entry] = entriesWith({ original: { amount: 5012, currency: 'USD' } })
  expect(entry?.lines.map((line) => line.original)).toEqual([null, null, { amount: -5012, currency: 'USD' }])
})

test('a credit note swaps the sides, and no line is negative', () => {
  const [entry] = entriesWith({
    lines: [{ ...MEAL_LINE, net: -4227, vat: -423 }],
    original: { amount: -5012, currency: 'USD' },
  })
  expect(sides(entry)).toEqual([
    ['625700', 0, 4227],
    ['445660', 0, 423],
    ['421000', 4650, 0],
  ])
  expect(entry?.lines.at(-1)?.original).toEqual({ amount: 5012, currency: 'USD' })
})

test('a discount inside an expense goes to the other side', () => {
  const [entry] = entriesWith({ lines: [MEAL_LINE, { ...MEAL_LINE, net: -1000, vat: -100 }] })
  expect(sides(entry)).toEqual([
    ['625700', 4227, 0],
    ['445660', 423, 0],
    ['625700', 0, 1000],
    ['445660', 0, 100],
    ['421000', 0, 3550],
  ])
})

test('entries are numbered without a gap, in the order of their review', () => {
  const expenses = [
    expense({ id: 'c', reviewedOn: '2026-12-02' }),
    expense({ id: 'a', reviewedOn: '2026-11-30' }),
    expense({ id: 'b', reviewedOn: '2026-11-30' }),
  ]
  const entries = entriesOf(expenses, { ...OPTIONS, firstNumber: 118 })
  expect(entries.map((entry) => [entry.number, entry.expenseId])).toEqual([
    [118, 'a'],
    [119, 'b'],
    [120, 'c'],
  ])
  expect(expenses.map((each) => each.id)).toEqual(['c', 'a', 'b'])
})

type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json }

test.each<[string, Parameters<typeof entriesWith>[0]]>([
  ['an ordinary expense', {}],
  ['a foreign currency', { original: { amount: 5012, currency: 'USD' } }],
  ['a credit note', { lines: [{ ...MEAL_LINE, net: -4227, vat: -423 }], original: { amount: -5012, currency: 'USD' } }],
  ['nothing where nothing is known', { receiptRef: null, lines: [{ ...MEAL_LINE, vatAccount: null, project: null }] }],
  [
    'amounts that cancel each other',
    {
      lines: [
        { ...MEAL_LINE, vat: 0 },
        { ...MEAL_LINE, account: '625100', net: -4227, vat: 0 },
      ],
      original: { amount: 0, currency: 'USD' },
    },
  ],
])('an entry is plain JSON, so that it can be stored and written later: %s', (_, changes) => {
  const entries = entriesWith(changes)
  // The types are checked too: a date, a class or a missing value would not be JSON.
  const json: Json = entries
  const stored: Entry[] = JSON.parse(JSON.stringify(json))
  expect(stored).toStrictEqual(entries)
  expect(buildCsv(stored, CSV_FORMATS.default)).toEqual(buildCsv(entries, CSV_FORMATS.default))
  expect(buildFec(stored, { validatedOn: '2026-12-01' })).toEqual(buildFec(entries, { validatedOn: '2026-12-01' }))
})

test('two lines of an expense on the same account stay two lines', () => {
  // One bill with food at 10% and wine at 20%: 40.00 + 4.00 and 10.00 + 2.00, so 56.00, then 12.00 more.
  const [entry] = entriesWith({
    lines: [
      { ...MEAL_LINE, net: 4000, vat: 400 },
      { ...MEAL_LINE, vatRate: 2000, net: 1000, vat: 200 },
      // The same account and the same rate, for another project.
      { ...MEAL_LINE, vatRate: 2000, net: 1000, vat: 200, project: 'P-13' },
    ],
  })
  expect(sides(entry)).toEqual([
    ['625700', 4000, 0],
    ['445660', 400, 0],
    ['625700', 1000, 0],
    ['445660', 200, 0],
    ['625700', 1000, 0],
    ['445660', 200, 0],
    ['421000', 0, 6800],
  ])
  expect(entry?.lines.map(({ project }) => project)).toEqual(['P-12', null, 'P-12', null, 'P-13', null, null])
})

test('no expense gives no entry', () => {
  expect(entriesOf([], OPTIONS)).toEqual([])
})

test('a thousand random expenses always balance', () => {
  const random = seededRandom(20261130)
  const expenses = Array.from({ length: 1000 }, (_, index) => {
    const sign = random(5) === 0 ? -1 : 1
    const lines = Array.from({ length: 1 + random(4) }, (): ExpenseLine => {
      const net = sign * (1 + random(500_000))
      const recoverable = random(3) > 0
      return {
        ...MEAL_LINE,
        net,
        vat: sign * random(100_000),
        vatAccount: recoverable ? '445660' : null,
        vatAccountName: recoverable ? 'TVA déductible' : null,
      }
    })
    return expense({ id: `exp-${index}`, lines })
  })
  const entries = entriesOf(expenses, OPTIONS)
  expect(entries).toHaveLength(1000)
  entries.forEach((entry, index) => {
    const debit = entry.lines.reduce((sum, line) => sum + line.debit, 0)
    const credit = entry.lines.reduce((sum, line) => sum + line.credit, 0)
    const gross = expenses[index]?.lines.reduce((sum, line) => sum + line.net + line.vat, 0) ?? 0
    expect(debit).toBe(Math.abs(gross))
    expect(credit).toBe(debit)
    expect(entry.lines.every((line) => line.debit >= 0 && line.credit >= 0)).toBe(true)
    expect(entry.lines.every((line) => (line.debit === 0) !== (line.credit === 0))).toBe(true)
  })
})

test.each<[string, Parameters<typeof entriesWith>[0], RegExp]>([
  ['an amount with decimals', { lines: [{ ...MEAL_LINE, net: 42.27 }] }, /exp-1.*whole number/],
  ['an amount that is not a number', { lines: [{ ...MEAL_LINE, vat: Number.NaN }] }, /exp-1.*whole number/],
  [
    'a total too large to be exact',
    { lines: [{ ...MEAL_LINE, net: Number.MAX_SAFE_INTEGER, vat: 2 }] },
    /exp-1.*whole number/,
  ],
  ['a rate with decimals', { lines: [{ ...MEAL_LINE, vatRate: 8.1 }] }, /exp-1.*rate/],
  ['no line', { lines: [] }, /exp-1.*no amount/],
  ['a day that does not exist', { reviewedOn: '2026-02-30' }, /exp-1.*2026-02-30/],
  ['a date in another format', { date: '03.11.2026' }, /exp-1.*03\.11\.2026/],
  ['an empty account', { lines: [{ ...MEAL_LINE, account: ' ' }] }, /exp-1.*account/],
  ['a VAT account without a name', { lines: [{ ...MEAL_LINE, vatAccountName: null }] }, /exp-1.*name.*445660/],
  ['an original amount of the other sign', { original: { amount: -5012, currency: 'USD' } }, /exp-1.*sign/],
  ['an unknown currency', { original: { amount: 5012, currency: 'usd' } }, /exp-1.*usd/],
  ['a currency that does not exist', { original: { amount: 5012, currency: 'ZZZ' } }, /exp-1.*ZZZ/],
])('%s is refused', (_, changes, message) => {
  expect(() => entriesWith(changes)).toThrow(message)
})

test('a trip that is worth nothing has its entry all the same', () => {
  const [entry] = entriesWith({ lines: [{ ...MEAL_LINE, net: 0, vat: 0, vatAccount: null, vatAccountName: null }] })
  expect(entry?.lines).toMatchObject([
    { kind: 'expense', account: MEAL_LINE.account, debit: 0, credit: 0 },
    { kind: 'employee', debit: 0, credit: 0 },
  ])
})

test('the same expense twice is refused, because it would be booked twice', () => {
  expect(() => entriesOf([expense(), expense()], OPTIONS)).toThrow(/exp-1.*twice/)
})

test.each([0, -1, 1.5])('%d is not a first number', (firstNumber) => {
  expect(() => entriesOf([], { ...OPTIONS, firstNumber })).toThrow(/first number/)
})

test('a line whose rate nobody knows has none, and is balanced all the same', () => {
  const noAccount = { vatAccount: null, vatAccountName: null }
  const [entry] = entriesWith({ lines: [{ ...MEAL_LINE, ...noAccount, vatRate: null, net: 4650, vat: 0 }] })
  expect(entry?.lines.map(({ vatRate, debit, credit }) => [vatRate, debit, credit])).toEqual([
    [null, 4650, 0],
    [null, 0, 4650],
  ])
})
