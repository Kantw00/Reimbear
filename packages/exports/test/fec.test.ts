import { expect, test } from 'vitest'
import { buildFec, type Entry, entriesOf, fecFileName } from '../src/index.ts'
import { entriesWith, expense, MEAL_LINE, OPTIONS, seededRandom } from './fixtures.ts'

declare const TextDecoder: new (
  label: string,
  options?: { ignoreBOM?: boolean },
) => { decode(bytes: Uint8Array): string }

/**
 * The table of article A47 A-1, VII, 1° of the "Livre des procédures fiscales":
 * https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000027804775. `false` marks the fields "à blanc si non utilisé".
 */
const LEGAL_FIELDS = [
  ['JournalCode', 'text', true],
  ['JournalLib', 'text', true],
  ['EcritureNum', 'text', true],
  ['EcritureDate', 'date', true],
  ['CompteNum', 'account', true],
  ['CompteLib', 'text', true],
  ['CompAuxNum', 'text', false],
  ['CompAuxLib', 'text', false],
  ['PieceRef', 'text', true],
  ['PieceDate', 'date', true],
  ['EcritureLib', 'text', true],
  ['Debit', 'number', true],
  ['Credit', 'number', true],
  ['EcritureLet', 'text', false],
  ['DateLet', 'date', false],
  ['ValidDate', 'date', true],
  ['Montantdevise', 'number', false],
  ['Idevise', 'text', false],
] as const

const FORMATS = {
  text: /\S/,
  account: /^\d{3}/,
  date: /^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/,
  number: /^-?\d+(,\d+)?$/,
}

const build = (entries: readonly Entry[] = entriesWith(), validatedOn = '2026-12-01') =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(buildFec(entries, { validatedOn }))

/** The lines after the header, each as an object with the legal names. */
function read(file: string): Record<string, string>[] {
  const [header = '', ...rows] = file.split('\r\n').slice(0, -1)
  const names = header.split('\t')
  return rows.map((row) => Object.fromEntries(row.split('\t').map((cell, index) => [names[index], cell])))
}

/**
 * The checks that "Test Compta Demat", the free tool of the French tax administration, makes on a flat file: the names
 * of the header, the same number of fields on each line, mandatory fields, the formats, and one side for each line.
 */
function check(file: string): string[] {
  const [header = '', ...rows] = file.split('\r\n').slice(0, -1)
  const problems = header === LEGAL_FIELDS.map(([name]) => name).join('\t') ? [] : ['header']
  rows.forEach((row, index) => {
    const cells = row.split('\t')
    if (cells.length !== LEGAL_FIELDS.length) problems.push(`line ${index + 2}: ${cells.length} fields`)
    LEGAL_FIELDS.forEach(([name, kind, mandatory], position) => {
      const cell = cells[position] ?? ''
      if (cell === '' ? mandatory : !FORMATS[kind].test(cell)) problems.push(`line ${index + 2}: ${name} ${cell}`)
    })
    if ((cells[11] === '0,00') === (cells[12] === '0,00')) problems.push(`line ${index + 2}: sides`)
  })
  return problems
}

test('the eighteen fields, in the legal order and format', () => {
  expect(build()).toBe(
    [
      LEGAL_FIELDS.map(([name]) => name),
      [
        ...['NDF', 'Notes de frais', '1', '20261130', '625700', 'Réceptions', '', '', 'R-0001', '20261103'],
        ...['Déjeuner client', '42,27', '0,00', '', '', '20261201', '', ''],
      ],
      [
        ...['NDF', 'Notes de frais', '1', '20261130', '445660', 'TVA déductible', '', '', 'R-0001', '20261103'],
        ...['Déjeuner client', '4,23', '0,00', '', '', '20261201', '', ''],
      ],
      [
        ...[
          'NDF',
          'Notes de frais',
          '1',
          '20261130',
          '421000',
          'Personnel - Rémunérations dues',
          'E042',
          'Zoé Exemple',
        ],
        ...['R-0001', '20261103', 'Déjeuner client', '0,00', '46,50', '', '', '20261201', '', ''],
      ],
    ]
      .map((cells) => `${cells.join('\t')}\r\n`)
      .join(''),
  )
})

test('a foreign currency is signed: positive at the debit, negative at the credit', () => {
  // The example of https://bofip.impots.gouv.fr/bofip/9028-PGP.html, § 260: 742.50 euros for 761.29 in the currency,
  // written -761,29 on the line of the credit and 761,29 on the line of the debit.
  const lines = [{ ...MEAL_LINE, net: 74250, vat: 0 }]
  const spent = read(build(entriesWith({ lines, original: { amount: 76129, currency: 'USD' } })))
  expect(spent.map((row) => [row.Debit, row.Credit, row.Montantdevise, row.Idevise])).toEqual([
    ['742,50', '0,00', '', ''],
    ['0,00', '742,50', '-761,29', 'USD'],
  ])
  const refund = [{ ...MEAL_LINE, net: -74250, vat: 0 }]
  const refunded = read(build(entriesWith({ lines: refund, original: { amount: -76129, currency: 'USD' } })))
  expect(refunded.map((row) => [row.Debit, row.Credit, row.Montantdevise, row.Idevise])).toEqual([
    ['0,00', '742,50', '', ''],
    ['742,50', '0,00', '761,29', 'USD'],
  ])
})

test.each([
  ['HUF', '-12345,00'],
  ['IQD', '-1234,500'],
  ['JPY', '-1234500'],
])('an amount in %s has the decimals of ISO 4217, whatever the runtime answers', (currency, expected) => {
  const rows = read(build(entriesWith({ original: { amount: 1234500, currency } })))
  expect(rows.at(-1)).toMatchObject({ Montantdevise: expected, Idevise: currency })
})

test('an expense without a receipt number is known by its own', () => {
  // § 180 of the same page: the field is filled in any case, with a value that the company chooses.
  expect(read(build(entriesWith({ receiptRef: null })))[0]?.PieceRef).toBe('exp-1')
})

test('hostile text cannot add a field or a line', () => {
  const text = '\t=1+1\r\n"quoted";\u0085a|b\u2028c 🍽️ '
  const file = build(entriesWith({ text }))
  expect(check(file)).toEqual([])
  expect(read(file)).toHaveLength(3)
  expect(read(file)[0]?.EcritureLib).toBe(`'=1+1 "quoted"; a|b c 🍽️`)
})

test('no text of the file runs as a formula in a spreadsheet', () => {
  const entries = entriesWith(
    {
      text: '\ufeff=1+1',
      receiptRef: 'x;＝1',
      employee: { id: '+1', name: '@Zoé', account: '421000' },
      lines: [{ ...MEAL_LINE, accountName: '-1', vat: 0 }],
    },
    { journal: '=A', journalName: 'x,=2', employeesAccountName: 'Müller, Söhne & Co' },
  )
  const [cost, employee] = read(build(entries))
  expect(cost).toMatchObject({
    JournalCode: "'=A",
    JournalLib: "x,'=2",
    CompteLib: "'-1",
    PieceRef: "x;'＝1",
    EcritureLib: "'=1+1",
    Debit: '42,27',
  })
  expect(employee).toMatchObject({ CompteLib: 'Müller, Söhne & Co', CompAuxNum: "'+1", CompAuxLib: "'@Zoé" })
})

test('an amount in a foreign currency keeps its sign', () => {
  const rows = read(build(entriesWith({ original: { amount: 5012, currency: 'USD' } })))
  expect(rows.at(-1)?.Montantdevise).toBe('-50,12')
})

test('a thousand random expenses pass the checks of the tax administration', () => {
  const random = seededRandom(47)
  const texts = ['Taxi', 'Hôtel\tParis', 'Repas\r\nclient', '=1+1', '🍽️']
  const expenses = Array.from({ length: 1000 }, (_, index) => {
    const sign = random(5) === 0 ? -1 : 1
    const vatAccount = random(2) === 0 ? null : '445660'
    return expense({
      id: `exp-${index}`,
      reviewedOn: `2026-11-${String(1 + random(30)).padStart(2, '0')}`,
      text: texts[random(texts.length)] ?? '',
      lines: [{ ...MEAL_LINE, vatAccount, net: sign * (1 + random(90_000)), vat: sign * random(20_000) }],
      original: random(3) === 0 ? { amount: sign * (1 + random(90_000)), currency: 'CHF' } : null,
    })
  })
  const file = build(entriesOf(expenses, OPTIONS))
  expect(check(file)).toEqual([])
  const numbers = read(file).map((row) => Number(row.EcritureNum))
  expect([...new Set(numbers)]).toEqual(Array.from({ length: 1000 }, (_, index) => index + 1))
  const dates = read(file).map((row) => row.EcritureDate ?? '')
  expect(dates).toEqual(dates.toSorted())
})

test.each<[string, Parameters<typeof entriesWith>[0], RegExp]>([
  ['an account outside the French chart', { employee: { id: 'E1', name: 'Zoé', account: 'EMP1' } }, /entry 1.*EMP1/],
  ['an empty text', { text: ' \t ' }, /entry 1.*EcritureLib/],
  ['an empty receipt number', { receiptRef: '' }, /entry 1.*PieceRef/],
])('%s is refused', (_, changes, message) => {
  expect(() => build(entriesWith(changes))).toThrow(message)
})

test('accounts in another currency than the euro are refused', () => {
  expect(() => build(entriesWith({}, { currency: 'CHF' }))).toThrow(/entry 1.*CHF/)
})

test('the validation cannot come before an entry', () => {
  expect(check(build(entriesWith(), '2026-11-30'))).toEqual([])
  expect(() => build(entriesWith(), '2026-11-29')).toThrow(/entry 1.*2026-11-30.*2026-11-29/)
  expect(() => build(entriesWith(), '2026-11-31')).toThrow(/2026-11-31/)
})

test('the name of the file: the SIREN, FEC and the closing date', () => {
  // Article A47 A-1, IX: "SirenFECAAAAMMJJ".
  expect(fecFileName('123456789', '2026-12-31')).toBe('123456789FEC20261231')
  expect(() => fecFileName('123 456 789', '2026-12-31')).toThrow(/nine digits/)
  expect(() => fecFileName('12345678900012', '2026-12-31')).toThrow(/nine digits/)
  expect(() => fecFileName('123456789', '31.12.2026')).toThrow(/31\.12\.2026/)
})
