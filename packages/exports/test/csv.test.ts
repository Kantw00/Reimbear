import { describe, expect, test } from 'vitest'
import { buildCsv, CSV_FORMATS, type CsvFormat, ENTRY_FIELDS, type EntryField, entriesOf } from '../src/index.ts'
import { entriesWith, expense, MEAL_LINE, OPTIONS } from './fixtures.ts'

// The standard of the platform decodes the files, so that the encoder is not checked against itself.
declare const TextDecoder: new (
  label: string,
  options?: { ignoreBOM?: boolean },
) => { decode(bytes: Uint8Array): string }

const PLAIN: CsvFormat = {
  columns: [
    { header: 'Account', field: 'account' },
    { header: 'Text', field: 'text' },
    { header: 'Debit', field: 'debit' },
    { header: 'Credit', field: 'credit' },
  ],
  delimiter: ',',
  decimal: '.',
  dates: 'YYYY-MM-DD',
  amounts: 'debit-credit',
  encoding: 'utf-8',
  headerRow: true,
}

/** The first line of the entries, with only these fields and the two amounts that the format asks for. */
function firstRow(fields: EntryField[], entries = entriesWith(), changes: Partial<CsvFormat> = {}) {
  const columns = [...fields, 'debit' as const, 'credit' as const].map((field) => ({ header: field, field }))
  const format = { ...PLAIN, headerRow: false, ...changes, columns }
  const label = format.encoding === 'windows-1252' ? 'windows-1252' : 'utf-8'
  const [row] = new TextDecoder(label).decode(buildCsv(entries, format)).split('42.27,\r\n')
  return row?.replace(/,$/, '')
}

const utf8 = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
const windows = (text: string) => firstRow(['text'], entriesWith({ text }), { encoding: 'windows-1252' })

test('one row for each line, with a header and CRLF after each row', () => {
  expect(utf8(buildCsv(entriesWith(), PLAIN))).toBe(
    [
      'Account,Text,Debit,Credit',
      '625700,Déjeuner client,42.27,',
      '445660,Déjeuner client,4.23,',
      '421000,Déjeuner client,,46.50',
      '',
    ].join('\r\n'),
  )
})

test('the header row can be left out', () => {
  expect(utf8(buildCsv(entriesWith(), { ...PLAIN, headerRow: false }))).toMatch(/^625700,/)
  expect(utf8(buildCsv([], PLAIN))).toBe('Account,Text,Debit,Credit\r\n')
})

test('signed amounts: a debit is positive, a credit is negative and is not taken for a formula', () => {
  const format: CsvFormat = {
    ...PLAIN,
    columns: [
      { header: 'Account', field: 'account' },
      { header: 'Amount', field: 'amount' },
    ],
    amounts: 'signed',
  }
  expect(utf8(buildCsv(entriesWith(), format))).toBe(
    'Account,Amount\r\n625700,42.27\r\n445660,4.23\r\n421000,-46.50\r\n',
  )
})

test('a decimal comma is quoted when the comma also separates the cells', () => {
  expect(utf8(buildCsv(entriesWith(), { ...PLAIN, decimal: ',' }))).toContain('\r\n625700,Déjeuner client,"42,27",\r\n')
  expect(utf8(buildCsv(entriesWith(), { ...PLAIN, decimal: ',', delimiter: ';' }))).toContain(
    '\r\n625700;Déjeuner client;42,27;\r\n',
  )
})

test.each([
  ['YYYY-MM-DD', '2026-11-30,2026-11-03'],
  ['DD.MM.YYYY', '30.11.2026,03.11.2026'],
  ['DD/MM/YYYY', '30/11/2026,03/11/2026'],
  ['YYYYMMDD', '20261130,20261103'],
] as const)('dates as %s', (dates, expected) => {
  expect(firstRow(['date', 'receiptDate'], entriesWith(), { dates })).toBe(expected)
})

test('every other field', () => {
  expect(firstRow(['number', 'journal', 'journalName', 'receiptRef', 'text'])).toBe(
    '1,NDF,Notes de frais,R-0001,Déjeuner client',
  )
  expect(firstRow(['accountName', 'employeeId', 'employeeName', 'project', 'vatRate', 'currency'])).toBe(
    'Réceptions,E042,Zoé Exemple,P-12,10.00,EUR',
  )
  expect(firstRow(['expenseId', 'reportId', 'originalAmount', 'originalCurrency'])).toBe('exp-1,rep-1,,')
  expect(firstRow(['receiptRef'], entriesWith({ receiptRef: null }))).toBe('')
})

test('the list of the fields holds each one that a column can have', () => {
  expect(ENTRY_FIELDS).toEqual([
    'number',
    'journal',
    'journalName',
    'date',
    'receiptDate',
    'receiptRef',
    'text',
    'account',
    'accountName',
    'employeeId',
    'employeeName',
    'project',
    'vatRate',
    'debit',
    'credit',
    'amount',
    'currency',
    'originalAmount',
    'originalCurrency',
    'expenseId',
    'reportId',
  ])
  const named = Object.values(CSV_FORMATS).flatMap(({ columns }) => columns.map(({ field }) => field))
  expect(named.filter((field) => !ENTRY_FIELDS.includes(field))).toEqual([])
})

test('the original amount has the decimals of its own currency', () => {
  const format: CsvFormat = {
    ...PLAIN,
    columns: [
      { header: 'Amount', field: 'amount' },
      { header: 'Original', field: 'originalAmount' },
      { header: 'Currency', field: 'originalCurrency' },
    ],
    amounts: 'signed',
  }
  const lastRow = (amount: number, currency: string) =>
    utf8(buildCsv(entriesWith({ original: { amount, currency } }), format))
      .split('\r\n')
      .at(-2)
  expect(lastRow(5012, 'USD')).toBe('-46.50,-50.12,USD')
  expect(lastRow(7600, 'JPY')).toBe('-46.50,-7600,JPY')
  expect(lastRow(156300, 'TND')).toBe('-46.50,-156.300,TND')
})

test('amounts below one unit keep their zeros', () => {
  const entries = entriesWith({ lines: [{ ...MEAL_LINE, net: 5, vat: 0 }] })
  expect(utf8(buildCsv(entries, PLAIN))).toContain('625700,Déjeuner client,0.05,\r\n')
})

test.each([
  ['a quote', 'the "big" one', '"the ""big"" one"'],
  ['a line break', 'one\r\ntwo', '"one\r\ntwo"'],
  ['the separator', 'one, two', '"one, two"'],
  ['another separator', 'one; two', '"one; two"'],
  ['a tab', 'one\ttwo', '"one\ttwo"'],
  ['an emoji', 'lunch 🍽️', 'lunch 🍽️'],
  ['a formula with =', '=1+1', "'=1+1"],
  ['a formula with +', '+1+1', "'+1+1"],
  ['a formula with -', '-1+1', "'-1+1"],
  ['a formula with @', '@SUM(A1)', "'@SUM(A1)"],
  ['a tab first', '\tlunch', `"'\tlunch"`],
  ['a tab, then a formula', '\t=1+1', `"'\t'=1+1"`],
  ['a carriage return first', '\rlunch', `"'\rlunch"`],
  ['a line feed first', '\nlunch', `"'\nlunch"`],
  ['a line feed, then a formula', '\n=1+1', `"'\n'=1+1"`],
  ['a formula with quotes', '=HYPERLINK("http://example.com")', `"'=HYPERLINK(""http://example.com"")"`],
  ['a formula later in the text', 'a=1', 'a=1'],
])('hostile text: %s', (_, text, expected) => {
  expect(firstRow(['text'], entriesWith({ text }))).toBe(expected)
})

const ENCODINGS = ['utf-8', 'utf-8-bom', 'windows-1252'] as const
const DELIMITERS = [',', ';', '\t'] as const
const FILES = ENCODINGS.flatMap((encoding) => DELIMITERS.map((delimiter) => ({ encoding, delimiter })))

describe.each(FILES)('a text in a file in $encoding separated by $delimiter', ({ encoding, delimiter }) => {
  /** The bytes of the only text cell, up to the separator that we write after it. */
  function cell(text: string): string {
    const columns = PLAIN.columns.filter(({ field }) => field !== 'account')
    const file = buildCsv(entriesWith({ text }), { ...PLAIN, columns, encoding, delimiter, headerRow: false })
    const label = encoding === 'windows-1252' ? encoding : 'utf-8'
    return new TextDecoder(label).decode(file).split(`${delimiter}42.27`)[0] as string
  }
  // Windows-1252 has no full-width letters: they become the ordinary ones.
  const wide = (sign: string) => (encoding === 'windows-1252' ? sign.normalize('NFKC') : sign)

  test.each([
    ['after a semicolon', 'x;=1+1', `"x;'=1+1"`],
    ['after a comma', 'x,=1+1', `"x,'=1+1"`],
    ['after a tab', 'x\t=1+1', `"x\t'=1+1"`],
    ['after a carriage return', 'x\r=1+1', `"x\r'=1+1"`],
    ['after a line feed', 'x\n=1+1', `"x\n'=1+1"`],
    ['after a quote', 'x"=1+1', `"x""'=1+1"`],
    ['after a separator and spaces', 'x; \u00a0 =1+1', `"x; \u00a0 '=1+1"`],
    ['after a quote and a space', 'x" @SUM(A1)', `"x"" '@SUM(A1)"`],
    ['after spaces only', '  =1+1', "  '=1+1"],
    ['after a control character', '\0=1+1', "'=1+1"],
    ['in several places', '=1;+2,-3\t@4', `"'=1;'+2,'-3\t'@4"`],
    ['after a byte order mark', '\ufeff=1+1', "'=1+1"],
    ['after zero-width characters', '\u200b\u2060\u200d=1+1', "'=1+1"],
  ])('a formula %s does not run', (_, text, expected) => {
    expect(cell(text)).toBe(expected)
  })

  test.each(['＝', '＋', '－', '＠'])('a full-width %s is a sign of a formula too', (sign) => {
    expect(cell(`${sign}1+1`)).toBe(`'${wide(sign)}1+1`)
    expect(cell(`x; ${sign}1+1`)).toBe(`"x; '${wide(sign)}1+1"`)
  })

  test('an invisible character after a separator does not hide a formula', () => {
    expect(cell('x;\u200b=1+1')).toBe(`"x;${encoding === 'windows-1252' ? '?' : '\u200b'}'=1+1"`)
  })

  test.each([
    ['Müller, Söhne & Co', '"Müller, Söhne & Co"'],
    ['Café-Bar - Zoé + Léa', 'Café-Bar - Zoé + Léa'],
    ['zoe@example.com', 'zoe@example.com'],
    ["L'Étoile", "L'Étoile"],
  ])('the ordinary %j keeps its characters', (text, expected) => {
    expect(cell(text)).toBe(expected)
  })
})

test('our own amounts and dates are quoted only for the separator of the file', () => {
  const amounts = (delimiter: CsvFormat['delimiter']) =>
    utf8(buildCsv(entriesWith(), { ...PLAIN, decimal: ',', delimiter, headerRow: false })).split('\r\n')[0]
  expect(amounts(',')).toBe('625700,Déjeuner client,"42,27",')
  expect(amounts(';')).toBe('625700;Déjeuner client;42,27;')
  expect(amounts('\t')).toBe('625700\tDéjeuner client\t42,27\t')
})

test('a long text of tabs or spaces is written at once', () => {
  const started = Date.now()
  for (const char of ['\t', ' ', ';', '\u200b']) firstRow(['text'], entriesWith({ text: `x${char.repeat(100_000)}x` }))
  expect(Date.now() - started).toBeLessThan(2000)
})

test('a header and every other text are neutralised too', () => {
  const columns = [{ header: '=1+1', field: 'project' as const }, ...PLAIN.columns]
  const entries = entriesWith({ lines: [{ ...MEAL_LINE, project: '@home' }] })
  expect(utf8(buildCsv(entries, { ...PLAIN, columns }))).toMatch(/^'=1\+1,.*\r\n'@home,/)
  const [column, ...others] = columns
  const hidden = [{ ...column, header: '\ufeffx;=1+1' } as (typeof columns)[number], ...others]
  expect(utf8(buildCsv(entries, { ...PLAIN, columns: hidden }))).toMatch(/^"x;'=1\+1",/)
})

test('the byte order mark comes only when it is asked for', () => {
  expect([...buildCsv(entriesWith(), { ...PLAIN, encoding: 'utf-8-bom' }).slice(0, 4)]).toEqual([
    0xef, 0xbb, 0xbf, 0x41,
  ])
  expect(buildCsv(entriesWith(), PLAIN)[0]).toBe(0x41)
})

test('Windows-1252: each character of the set has one byte', () => {
  // https://encoding.spec.whatwg.org/#windows-1252: all but the control characters U+0080 to U+009F.
  const bytes = Uint8Array.from({ length: 256 }, (_, byte) => byte)
  const text = [...new TextDecoder('windows-1252').decode(bytes)].filter((char) => !/[\p{Cc}",]/u.test(char)).join('')
  expect(text).toContain('€')
  expect(windows(`a${text}`)).toBe(`"a${text}"`)
})

test.each([
  ['Łódź, Kraków', '"Lódz, Kraków"'],
  ['Őrség Ţară Șoimuș', 'Orség Tara Soimus'],
  ['Đakovo ıspanak', 'Dakovo ispanak'],
  ['e\u0301te\u0301', 'été'],
  ['STRAẞE', 'STRAßE'],
  ['1\u202f284 non\u2011stop', '1 284 non-stop'],
  ['ﬁn ⅓', 'fin 1/3'],
  ['Αθήνα', '?????'],
  ['lunch 🍽️ 👨‍👩‍👧', 'lunch ? ?'],
  ['a\x81', 'a?'],
])('Windows-1252: %j becomes %j', (text, expected) => {
  expect(windows(text)).toBe(expected)
})

test('Windows-1252: a formula hidden behind look-alike characters is neutralised', () => {
  expect(windows('＝1+1')).toBe("'=1+1")
  expect(windows('a＂b')).toBe('"a""b"')
})

test.each([
  ['HUF', 1234500, '12345.00'],
  ['IQD', 1234500, '1234.500'],
  ['JPY', 1234500, '1234500'],
  ['CLF', 1234500, '123.4500'],
])('an amount in %s has the decimals of ISO 4217, whatever the runtime answers', (currency, amount, expected) => {
  const columns = [...PLAIN.columns, { header: 'Original', field: 'originalAmount' as const }]
  const original = { amount, currency }
  const abroad = utf8(buildCsv(entriesWith({ original }), { ...PLAIN, columns }))
  expect(abroad).toContain(`,,46.50,-${expected}\r\n`)
})

test('the accounts of a Hungarian company are in forints with two decimals', () => {
  const entries = entriesWith({ lines: [{ ...MEAL_LINE, net: 1234500, vat: 0 }] }, { currency: 'HUF' })
  expect(utf8(buildCsv(entries, { ...PLAIN, headerRow: false }))).toBe(
    '625700,Déjeuner client,12345.00,\r\n421000,Déjeuner client,,12345.00\r\n',
  )
})

test('the columns have to agree with the kind of amounts', () => {
  const build = (fields: EntryField[], amounts: CsvFormat['amounts']) => () =>
    buildCsv([], { ...PLAIN, amounts, columns: fields.map((field) => ({ header: field, field })) })
  expect(build(['account', 'debit', 'credit'], 'signed')).toThrow(/signed.*amount/)
  expect(build(['account', 'amount'], 'debit-credit')).toThrow(/debit-credit.*debit.*credit/)
  expect(build(['account', 'debit'], 'debit-credit')).toThrow(/debit-credit/)
  expect(build(['account', 'amount', 'debit', 'credit'], 'debit-credit')).toThrow(/debit-credit/)
  expect(build([], 'debit-credit')).toThrow(/debit-credit/)
})

test('the named formats', () => {
  const settings = ({ columns: _, ...rest }: CsvFormat) => rest
  expect(Object.keys(CSV_FORMATS)).toEqual(['default', 'swiss', 'french', 'german'])
  expect(settings(CSV_FORMATS.default)).toMatchObject({ delimiter: ',', decimal: '.', dates: 'YYYY-MM-DD' })
  expect(settings(CSV_FORMATS.swiss)).toMatchObject({ delimiter: ';', decimal: '.', dates: 'DD.MM.YYYY' })
  expect(settings(CSV_FORMATS.french)).toMatchObject({
    delimiter: ';',
    decimal: ',',
    dates: 'DD/MM/YYYY',
    encoding: 'windows-1252',
  })
  expect(settings(CSV_FORMATS.german)).toMatchObject({
    delimiter: ';',
    decimal: ',',
    dates: 'DD.MM.YYYY',
    encoding: 'windows-1252',
  })
})

test('a whole file in the French format', () => {
  const entries = entriesOf([expense({ text: 'Déjeuner; "Chez Zoé"' })], OPTIONS)
  const rows = new TextDecoder('windows-1252').decode(buildCsv(entries, CSV_FORMATS.french)).split('\r\n')
  expect(rows).toEqual([
    'Number;Journal;Date;Receipt date;Receipt;Account;Account name;Text;Employee;Project;VAT rate;Debit;Credit;Currency',
    '1;NDF;30/11/2026;03/11/2026;R-0001;625700;Réceptions;"Déjeuner; ""Chez Zoé""";Zoé Exemple;P-12;10,00;42,27;;EUR',
    '1;NDF;30/11/2026;03/11/2026;R-0001;445660;TVA déductible;"Déjeuner; ""Chez Zoé""";Zoé Exemple;;10,00;4,23;;EUR',
    '1;NDF;30/11/2026;03/11/2026;R-0001;421000;Personnel - Rémunérations dues;"Déjeuner; ""Chez Zoé""";Zoé Exemple;;;;46,50;EUR',
    '',
  ])
})
