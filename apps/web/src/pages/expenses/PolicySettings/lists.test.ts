import { expect, test } from 'vitest'
import { corrected, type Marks, type PastedLine, readPasted, written } from './pasted.ts'
import { currentRow, rowsOf } from './placeRows.ts'
import type { HotelPlace } from './policyTypes.ts'

const COUNTRIES = { CHF: 'CH', EUR: 'DE', GBP: 'GB', IDR: 'ID', KWD: 'KW', USD: 'US', ZMW: 'ZM' } as const
type Currency = keyof typeof COUNTRIES
const of = (currency: Currency) => ({ currency, country: COUNTRIES[currency] })
const read = (text: string, currency: Currency = 'CHF', marks: Marks = {}) => readPasted(text, of(currency), marks)
const lines = (text: string, currency: Currency = 'CHF') =>
  read(text, currency).lines.map(({ line, city, country, amount }) => [line, city, country, amount])
function lineOf(text: string, wanted: number): PastedLine {
  const found = read(text).lines.find(({ line }) => line === wanted)
  if (!found) throw new Error(`There is no line ${wanted}`)
  return found
}

test('a list is read as a spreadsheet copies it, without the names of its columns', () => {
  const text = 'City\tCountry\tAmount\nZurich\tSwitzerland\t220\n\n\tPortugal\tCHF 160.50\nBasel;Switzerland;1’900\n'
  expect(lines(text)).toEqual([
    [2, 'Zurich', 'Switzerland', 22_000],
    [4, '', 'Portugal', 16_050],
    [5, 'Basel', 'Switzerland', 190_000],
  ])
  expect(lines('"Zurich","Switzerland","220"')).toEqual([[1, 'Zurich', 'Switzerland', 22_000]])
  expect(lines('Zurich\tSwitzerland\t220.–')).toEqual([[1, 'Zurich', 'Switzerland', 22_000]])
  // One line of words alone is no heading of anything.
  expect(lines('City\tCountry\tAmount')).toEqual([[1, 'City', 'Country', null]])
})

test('a comma in an amount neither cuts it nor drops what follows', () => {
  const amounts = (text: string, currency: Currency = 'CHF') =>
    read(text, currency).lines.map(({ typed, amount }) => [typed, amount])
  const text = [
    'City,Country,Amount',
    'Paris,France,210.50',
    'Lyon,France,1,250.00',
    'Basel,Switzerland,190,50',
    'Nice,France,"1,250.00"',
    'Bern,Switzerland,CHF 1,250',
    'Zug,Switzerland,180,,',
    'Chur,Switzerland,180,--',
  ]
  expect(amounts(text.join('\n'))).toEqual([
    ['210.50', 21_050],
    ['1,250.00', 125_000],
    ['190,50', 19_050],
    ['1,250.00', 125_000],
    ['CHF 1,250', 125_000],
    ['180', 18_000],
    ['180,--', 18_000],
  ])
  // What can be more than one amount, or an amount and something else, is asked for.
  for (const typed of ['120,180', '210,central', ',210', '190,5', '100,200,300']) {
    expect(read(`Lyon,France,${typed}`).lines, typed).toMatchObject([{ typed, amount: null, isDivided: true }])
  }
  expect(amounts('Jakarta,Indonesia,2,500,000', 'IDR')).toEqual([['2,500,000', 250_000_000]])
  expect(corrected(text.join('\n'), lineOf(text.join('\n'), 4), { country: 'CH' })).toContain('\nBasel\tCH\t190,50\n')
})

test('cells in quotes are read as a file of a spreadsheet has them', () => {
  expect(lines('"Frankfurt, Main","Germany","210"\n"The ""Hub"" inn";CH;90')).toEqual([
    [1, 'Frankfurt, Main', 'Germany', 21_000],
    [2, 'The "Hub" inn', 'CH', 9_000],
  ])
  // One that nothing closes is only a sign.
  expect(lines('"Paris,France,210')).toEqual([[1, '"Paris', 'France', 21_000]])
})

test('a place that stands first is not taken for the names of the columns', () => {
  for (const first of ['Zurich\tSwitzerland\ton request', 'Zürich\tSuisse\t', 'Bern\tch\t?', '\tDänemark\t']) {
    const { names, lines } = read(`${first}\nBern\tSwitzerland\t180`)
    expect(names, first).toBeNull()
    expect(lines.map(({ line, amount }) => [line, amount])).toEqual([
      [1, null],
      [2, 18_000],
    ])
  }
  const { names, lines } = read('Ville\tPays\tMontant\nBern\tSwitzerland\t180')
  expect(names).toEqual({ line: 1, text: 'Ville, Pays, Montant' })
  expect(lines).toHaveLength(1)
})

test('an amount is read as people in Switzerland write it', () => {
  for (const typed of ['Fr. 180', 'SFr. 180', 'sfr 180', 'Fr.180.--', '180.--', '180.-', '180 Fr.', 'CHF 180.00']) {
    expect(lines(`Bern\tCH\t${typed}`), typed).toEqual([[1, 'Bern', 'CH', 18_000]])
  }
  expect(lines('Paris\tFR\tFr. 180', 'EUR')).toEqual([[1, 'Paris', 'FR', null]])
})

test('the code and the signs of the currency of the company are taken on either side', () => {
  const amountIn = (currency: Currency, typed: string) => read(`Paris\tFR\t${typed}`, currency).lines[0]?.amount
  for (const typed of ['210,00 €', '€ 210', '€210.00', '210 €', 'EUR 210', '210,00\u00a0€', '210 eur']) {
    expect(amountIn('EUR', typed), typed).toBe(21_000)
  }
  expect(amountIn('EUR', '1.250,00 €')).toBe(125_000)
  expect(amountIn('USD', '$320')).toBe(32_000)
  expect(amountIn('GBP', '£180')).toBe(18_000)
  expect(amountIn('IDR', 'Rp 2.500.000')).toBe(250_000_000)
  // With commas between the columns too, whether the amount is in quotes or not.
  expect(lines('Paris,France,"1.250,00 €"\nLyon,France,€ 1,250.00\nNice,France,190,50 €', 'EUR')).toEqual([
    [1, 'Paris', 'France', 125_000],
    [2, 'Lyon', 'France', 125_000],
    [3, 'Nice', 'France', 19_050],
  ])
  for (const typed of ['210,00 €', '€ 210', '$320', '150 EUR', '3500 Kč', 'USD 100']) {
    expect(read(`Paris\tFR\t${typed}`).lines[0], typed).toMatchObject({ amount: null, foreign: expect.any(String) })
  }
})

test.each(['\t', ';', ','])('a currency in a column of its own is read, with %j between the columns', (separator) => {
  const text = [
    ['City', 'Country', 'Amount', 'Currency'],
    ['Vienna', 'Austria', '150', 'EUR'],
    ['Prague', 'Czechia', '3500', 'CZK'],
    ['Sofia', 'Bulgaria', '200', 'BGN'],
    ['Tokyo', 'Japan', '30000', '¥'],
    ['Basel', 'Switzerland', '180', 'CHF'],
    ['Bern', 'Switzerland', '170', ''],
    ['Zug', 'Switzerland', '160', 'Fr.'],
  ]
  const joined = text.map((row) => row.join(separator)).join('\n')
  const expected = [
    ['Vienna', null, 'EUR'],
    ['Prague', null, 'CZK'],
    ['Sofia', null, 'BGN'],
    ['Tokyo', null, '¥'],
    ['Basel', 18_000, null],
    ['Bern', 17_000, null],
    ['Zug', 16_000, null],
  ]
  const found = (list: string) => {
    const { lines, unread } = read(list)
    expect(unread).toBeNull()
    return lines.map(({ city, amount, foreign }) => [city, amount, foreign])
  }
  expect(found(joined)).toEqual(expected)
  // Without the names of the columns, and with the currency before the amount.
  expect(found(joined.split('\n').slice(1).join('\n'))).toEqual(expected)
  const before = text.slice(1).map(([city, country, amount, currency]) => [city, country, currency, amount])
  const withCurrency = before.filter(([, , currency]) => currency !== '')
  expect(found(withCurrency.map((row) => row.join(separator)).join('\n'))).toEqual(
    expected.filter(([city]) => city !== 'Bern'),
  )
})

test('a currency in the name of the column counts for every line that names none itself', () => {
  for (const name of ['Amount (EUR)', 'Price in EUR', 'Night, €']) {
    const text = `City\tCountry\t${name}\nVienna\tAustria\t150\nBasel\tSwitzerland\tCHF 180`
    expect(read(text).lines, name).toMatchObject([
      { amount: null, foreign: name.includes('€') ? '€' : 'EUR' },
      { amount: 18_000, foreign: null },
    ])
    const [vienna] = read(text).lines
    if (!vienna) throw new Error('Vienna has a line')
    const typed = written(14_050, of('CHF'), { locale: 'en-CH', foreign: vienna.foreign })
    expect(read(corrected(text, vienna, { typed })).lines[0]).toMatchObject({ amount: 14_050, foreign: null })
  }
  expect(lines('City\tCountry\tAmount (CHF)\nBern\tSwitzerland\t180')).toEqual([[2, 'Bern', 'Switzerland', 18_000]])
})

test('what else stands after the amount is left out, and said', () => {
  const text = (separator: string) =>
    ['City|Country|From|To|Comment', 'Paris|France|150|210|', 'Lyon|France|120|180|central', 'Nice|France|100']
      .join('\n')
      .replaceAll('|', separator)
  for (const separator of ['\t', ';', ',']) {
    const { lines, unread } = read(text(separator))
    expect(
      lines.map(({ amount }) => amount),
      separator,
    ).toEqual([15_000, 12_000, 10_000])
    expect(unread).toEqual({ columns: ['To', 'Comment'], count: 2, text: '210' })
  }
  expect(read('Paris;France;150;210\nLyon;France;120').unread).toEqual({ columns: [], count: 1, text: '210' })
  expect(read('Paris;France;150;;').unread).toBeNull()
})

test('the names of the columns say which cell between commas is the amount', () => {
  const withNames = (...rows: string[]) =>
    read(['City,Country,Amount,Currency', ...rows].join('\n')).lines.map(({ typed, amount, isDivided }) => [
      ...[typed, amount, isDivided],
    ])
  expect(withNames('Paris,France,210,CHF', 'Lyon,France,180,CHF', 'Nice,France,"1,250.00",CHF')).toEqual([
    ['210', 21_000, false],
    ['180', 18_000, false],
    ['1,250.00', 125_000, false],
  ])
  // A line with more cells than there are names, or with figures where the currency stands, is asked about.
  expect(withNames('Paris,France,1,250.00,CHF', 'Lyon,France,1,250', 'Nice,France,190,50')).toEqual([
    ['1,250.00', null, true],
    ['1,250', null, true],
    ['190,50', null, true],
  ])
  expect(read('City,Country,Hotel,Comment\nLyon,France,190,50\nNice,France,90,central').lines).toMatchObject([
    { typed: '190,50', isDivided: true },
    { amount: 9_000 },
  ])
  expect(read('City,Country,Hotel,Dinner\nLyon,France,190,50')).toMatchObject({
    lines: [{ typed: '190', amount: 19_000 }],
    unread: { columns: ['Dinner'] },
  })
  // Without names, the currency of the company is still a part of the amount.
  expect(lines('Lyon,France,180,CHF\nNice,France,1,250.00,CHF')).toEqual([
    [1, 'Lyon', 'France', 18_000],
    [2, 'Nice', 'France', 125_000],
  ])
})

test('the names of the columns are found above a place without an amount, and below a title', () => {
  const rows = ['City\tCountry\tAmount', 'Zurich\tSwitzerland\t', 'Basel\tSwitzerland\t180']
  expect(read(rows.join('\n'))).toMatchObject({
    titles: [],
    names: { line: 1, text: 'City, Country, Amount' },
    lines: [
      { line: 2, city: 'Zurich', amount: null },
      { line: 3, amount: 18_000 },
    ],
  })
  for (const title of [['Hotels 2026'], ['Hotels, rates of 2026', '', 'Valid from January']]) {
    const { titles, names, lines } = read([...title, ...rows].join('\n'))
    expect(titles.map(({ text }) => text)).toEqual(title.filter(Boolean))
    expect(names).toMatchObject({ line: title.length + 1 })
    expect(lines).toHaveLength(2)
  }
  // Nothing but a title goes before them.
  expect(read('Basel\tSwitzerland\t180\nCity\tCountry\tAmount\nBern\tSwitzerland\t170')).toMatchObject({
    ...{ titles: [], names: null },
  })
})

test('in dinars, one answer says what a mark means in the whole list', () => {
  const text = 'Kuwait City\tKW\t45.500\nDubai\tAE\t1.284\nLondon\tGB\t0.750\nParis\tFR\t1,250\nRome\tIT\t60'
  const amounts = (marks?: Marks) => read(text, 'KWD', marks).lines.map(({ amount, between }) => amount ?? between)
  expect(amounts()).toEqual([
    { decimals: 45_500, thousands: 45_500_000 },
    { decimals: 1_284, thousands: 1_284_000 },
    750,
    { decimals: 1_250, thousands: 1_250_000 },
    60_000,
  ])
  expect(amounts({ '.': 'decimals', ',': 'thousands' })).toEqual([45_500, 1_284, 750, 1_250_000, 60_000])
  // A line that is corrected says it by itself, whatever was answered for the others.
  for (const amount of [1_284, 1_284_000, 500, 45_500]) {
    const typed = written(amount, of('KWD'), { locale: 'en-GB', foreign: null })
    for (const meant of ['decimals', 'thousands'] as const) {
      expect(read(`Oslo\tNO\t${typed}`, 'KWD', { '.': meant, ',': meant }).lines[0]?.amount, typed).toBe(amount)
    }
  }
})

test('a letter behind an amount that is the currency or counts thousands is asked about by itself', () => {
  const text = 'Lusaka\tZM\t1,500 K\nNdola\tZM\t2K\nParis\tFR\t900'
  const amounts = (marks: Marks = {}) => read(text, 'ZMW', marks).lines.map(({ amount, between }) => amount ?? between)
  expect(amounts()).toEqual([
    { decimals: 150_000, thousands: 150_000_000 },
    { decimals: 200, thousands: 200_000 },
    90_000,
  ])
  expect(amounts({ k: 'thousands', ',': 'decimals' })).toEqual([150_000_000, 200_000, 90_000])
})

test('2,000 lines are read in a moment', () => {
  const row = (index: number) => `Town ${index},France,${100 + (index % 90)},${index % 2 ? 'CHF' : 'EUR'},central`
  const text = ['City,Country,Amount,Currency,Comment', ...Array.from({ length: 2_000 }, (_, index) => row(index))]
  const start = performance.now()
  expect(read(text.join('\n')).lines.filter(({ amount }) => amount !== null)).toHaveLength(1_000)
  expect(performance.now() - start).toBeLessThan(2_000)
})

test('what is no amount in the currency of the company is not guessed', () => {
  for (const amount of ['ca. 200', 'EUR 200', '', '-5', '200-250']) {
    expect(lines(`Vienna\tAustria\t${amount}`), amount).toEqual([[1, 'Vienna', 'Austria', null]])
  }
  expect(lines('Jakarta\tIndonesia\tIDR 2.500.000', 'IDR')).toEqual([[1, 'Jakarta', 'Indonesia', 250_000_000]])
})

test('a line is corrected in its place', () => {
  const text = 'Zurich\tSwitzerland\t220\r\nVienna;Austria;ca. 200'
  expect(corrected(text, lineOf(text, 2), { typed: '200' })).toBe('Zurich\tSwitzerland\t220\nVienna\tAustria\t200')
  expect(corrected(text, lineOf(text, 1), { country: 'CH' })).toContain('Zurich\tCH\t220')
})

const place = (id: string, more: Partial<HotelPlace>): HotelPlace => ({
  ...{ id, country: 'FR', city: null, cityId: null, amount: 15_000 },
  ...more,
})
const NAMES: Record<string, string> = { FR: 'France', PT: 'Portugal' }
const rows = (places: HotelPlace[], wanted = '', cityIds: number[] = []) =>
  rowsOf(places, {
    ...{ wanted, cityIds, locale: 'en-GB' },
    countryOf: (code) => NAMES[code] ?? code,
    regionOf: () => 'Cities around Paris',
  }).map(({ city, country, amount, places }) => [city, country, amount, places.length])

const LIST = [
  place('else', { country: null }),
  place('porto', { country: 'PT', city: 'Porto', cityId: 1 }),
  place('france', { amount: 21_000 }),
  ...['Créteil', 'Versailles', 'Meaux'].map((city, index) =>
    place(city, { city, cityId: 10 + index, region: 'paris-region' as const }),
  ),
]

test('the cities of a region are one line, as long as they have one amount', () => {
  expect(rows(LIST)).toEqual([
    [null, 'France', 21_000, 1],
    ['Cities around Paris', 'France', 15_000, 3],
    ['Porto', 'Portugal', 15_000, 1],
  ])
  const dearer = LIST.map((each) => (each.id === 'Versailles' ? { ...each, amount: 30_000 } : each))
  expect(rows(dearer)).toEqual([
    [null, 'France', 21_000, 1],
    ['Cities around Paris', 'France', 15_000, 2],
    ['Versailles', 'France', 30_000, 1],
    ['Porto', 'Portugal', 15_000, 1],
  ])
})

test('a line that somebody else changed meanwhile holds only what is still as it was shown', () => {
  const [region] = rowsOf(LIST, {
    ...{ wanted: 'around', cityIds: [], locale: 'en-GB' },
    countryOf: (code) => code,
    regionOf: () => 'Cities around Paris',
  })
  if (!region) throw new Error('The region has a line')
  const now = (places: HotelPlace[]) => {
    const { amount, places: left, overtaken } = currentRow(region, places)
    return { amount, left: left.map(({ id }) => id), overtaken }
  }
  const all = ['Créteil', 'Versailles', 'Meaux']
  expect(now(LIST)).toEqual({ amount: 15_000, left: all, overtaken: [] })
  const changed = LIST.filter(({ id }) => id !== 'Meaux').map((each) =>
    each.id === 'Créteil' ? { ...each, amount: 20_000 } : each,
  )
  expect(now(changed)).toEqual({
    ...{ amount: 15_000, left: ['Versailles'] },
    overtaken: [
      { name: 'Créteil', amount: 20_000 },
      { name: 'Meaux', amount: null },
    ],
  })
  // When the whole region has another amount, that is the one that counts now.
  const dearer = LIST.map((each) => (each.region ? { ...each, amount: 20_000 } : each))
  expect(now(dearer)).toEqual({ amount: 20_000, left: all, overtaken: [] })
  expect(now([])).toEqual({ amount: 15_000, left: all, overtaken: [] })
})

test('a search finds a city of a region by itself, and others without accents or by another name', () => {
  expect(rows(LIST, 'versa')).toEqual([['Versailles', 'France', 15_000, 1]])
  expect(rows(LIST, 'CRETEIL')).toEqual([['Créteil', 'France', 15_000, 1]])
  expect(rows(LIST, 'around')).toEqual([['Cities around Paris', 'France', 15_000, 3]])
  expect(rows(LIST, 'franc')).toHaveLength(2)
  expect(rows(LIST, 'oporto', [1])).toEqual([['Porto', 'Portugal', 15_000, 1]])
  expect(rows(LIST, 'rome')).toEqual([])
})

test('2,000 places are in their order in a moment', () => {
  const many = Array.from({ length: 2_000 }, (_, index) =>
    place(`p${index}`, { city: `Town ${index}`, cityId: index + 1, country: index % 2 ? 'FR' : 'PT' }),
  )
  const start = performance.now()
  expect(rows(many)).toHaveLength(2_000)
  expect(rows(many, 'town 19')).toHaveLength(111)
  // A tenth of a second on a computer with nothing else to do.
  expect(performance.now() - start).toBeLessThan(2_000)
})
