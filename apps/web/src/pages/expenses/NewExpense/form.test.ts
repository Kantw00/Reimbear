import { COUNTRIES, currencyOf, isCurrencyCode, latestDay, todayIn } from '@reimbear/core'
import { expect, test } from 'vitest'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import {
  asking,
  blankForm,
  changesBetween,
  contentOf,
  type Expense,
  type Form,
  type FormContext,
  formOf,
  isOtherScript,
  leftOut,
  linesOf,
  parseNights,
  parsePercent,
  problemsOf,
  type Question,
  textOf,
} from './form.ts'
import { heldOf } from './held.ts'
import { countriesIn } from './places.ts'

const SWISS: FormContext = {
  home: 'CH',
  companyCurrency: 'CHF',
  locale: 'de-CH',
  latestDay: '2026-03-10',
  today: '2026-03-09',
  standardRate: 810,
  asksWho: new Set(['meal']),
}
const form = (parts: Partial<Form> = {}): Form => ({ ...blankForm('CH', 'CHF'), ...parts })
const line = (key: number, rate: number | null, gross: number | null = null) =>
  ({ key, rate, gross, vat: 'calculated' }) as const

const STORED: Expense = {
  id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e05',
  version: 3,
  kind: 'purchase',
  reportId: null,
  spentOn: '2026-02-06',
  datePrinted: null,
  merchant: 'Lantern Street Diner',
  merchantLatin: null,
  note: null,
  categoryId: 'meal',
  projectId: null,
  country: 'US',
  currency: 'USD',
  currencyDigits: 2,
  amount: 6771,
  tip: 1000,
  companyAmount: 5300,
  rate: null,
  rateSource: 'card',
  rateDay: null,
  receiptId: null,
  confirmedFields: [],
  attendees: ['Ada', 'Dana Wells'],
  lines: [{ vatRate: 0, gross: 6771, vat: 0 }],
  taxes: [{ label: 'State tax', rate: 400, amount: 212 }],
  trip: null,
  wasSent: false,
  ...WITHOUT_POLICY,
  missing: [],
  findings: [],
}

test('one rate is proposed at home: the usual one, on the whole amount', () => {
  // 62.10 with 8.1% VAT holds 62.10 × 8.1 / 108.1 = 4.6532.
  expect(contentOf(form({ amount: 6210 }), SWISS).lines).toEqual([{ vatRate: 810, gross: 6210, vat: 465 }])
  // Nothing is proposed where the rates of the day are not known.
  expect(contentOf(form({ amount: 6210 }), { ...SWISS, standardRate: null }).lines).toEqual([])
})

test('the last rate takes what the others leave', () => {
  const lines = [line(0, 260, 2000), line(1, 810)]
  // 20.00 × 2.6 / 102.6 = 0.5068, and 42.10 × 8.1 / 108.1 = 3.1546.
  expect(contentOf(form({ amount: 6210, lines }), SWISS).lines).toEqual([
    { vatRate: 260, gross: 2000, vat: 51 },
    { vatRate: 810, gross: 4210, vat: 315 },
  ])
  expect(linesOf(form({ amount: 5000, lines }), 810).at(-1)?.gross).toBe(3000)
})

test('a tip carries no VAT, wherever it stands', () => {
  // 53.00 × 8.1 / 108.1 = 3.9713. On the whole 58.00 it would be 4.35.
  const withTip = form({ amount: 5800, tip: 500 })
  expect(contentOf(withTip, SWISS).lines).toEqual([{ vatRate: 810, gross: 5800, vat: 397 }])
  // It is in the rest, unless a line without VAT holds it: 58.00 less 5.00 leaves 53.00 at 8.1%.
  const lines = [line(0, 0, 500), line(1, 810)]
  expect(contentOf(form({ amount: 5800, tip: 500, lines }), SWISS).lines).toEqual([
    { vatRate: 0, gross: 500, vat: 0 },
    { vatRate: 810, gross: 5300, vat: 397 },
  ])
  // 20.00 × 2.6 / 102.6 = 0.5068, and (38.00 - 5.00) × 8.1 / 108.1 = 2.4727.
  expect(contentOf(form({ amount: 5800, tip: 500, lines: [line(0, 260, 2000), line(1, 810)] }), SWISS).lines).toEqual([
    { vatRate: 260, gross: 2000, vat: 51 },
    { vatRate: 810, gross: 3800, vat: 247 },
  ])
  // A tip that is larger than the rest leaves nothing to tax there.
  const large = form({ amount: 5800, tip: 4000, lines: [line(0, 260, 5000), line(1, 810)] })
  expect(contentOf(large, SWISS).lines?.at(-1)).toEqual({ vatRate: 810, gross: 800, vat: 0 })

  const stored = { ...STORED, country: 'CH', currency: 'CHF', amount: 5800, tip: 500, taxes: [] }
  const again = (vat: number) => formOf({ ...stored, lines: [{ vatRate: 810, gross: 5800, vat }] }, SWISS).lines[0]?.vat
  expect([again(397), again(435)]).toEqual(['calculated', 435])
})

test('somebody in Auckland enters the day that has begun there, for a company in Los Angeles', () => {
  const now = new Date('2026-12-31T11:30:00Z')
  expect(todayIn('America/Los_Angeles', now)).toBe('2026-12-31')
  expect(todayIn('Pacific/Auckland', now)).toBe('2027-01-01')
  const american = { ...SWISS, home: 'US', companyCurrency: 'USD', latestDay: latestDay(now) }
  const spentOn = (day: string) => problemsOf(form({ country: 'NZ', currency: 'NZD', spentOn: day }), american)
  expect(spentOn('2027-01-01')).toEqual({})
  // It has begun nowhere.
  expect(spentOn('2027-01-02')).toEqual({ spentOn: 'dateInFuture' })
})

test('what does not fit is said, and never sent', () => {
  const tooHigh = form({ amount: 1500, lines: [line(0, 260, 2000), line(1, 810)], tip: 1600, spentOn: '2026-03-11' })
  expect(problemsOf(tooHigh, SWISS)).toEqual({ lines: 'linesTooHigh', tip: 'tipTooHigh', spentOn: 'dateInFuture' })
  expect(contentOf(tooHigh, SWISS)).toMatchObject({ amount: 1500, lines: [], tip: null, spentOn: null })

  const abroad = form({ country: 'US', currency: 'USD', amount: 100 })
  const taxes = [{ key: 0, label: 'Sales tax', rate: '', amount: 101 }]
  expect(problemsOf({ ...abroad, taxes }, SWISS)).toEqual({ taxes: 'taxesTooHigh' })
  expect(contentOf({ ...abroad, taxes }, SWISS).taxes).toEqual([])
  const nameless = [{ key: 0, label: ' ', rate: '4', amount: 4 }]
  expect(problemsOf({ ...abroad, taxes: nameless }, SWISS)).toEqual({ taxes: 'taxesUnfinished' })
})

test('at home there are lines and no taxes, abroad taxes and no lines', () => {
  const taxes = [
    { key: 0, label: 'State tax', rate: '4', amount: 212 },
    { key: 1, label: 'MCTD surcharge', rate: '0.375', amount: 20 },
    { key: 2, label: '', rate: '', amount: null },
  ]
  const both = form({ amount: 6771, taxes })
  expect(contentOf(both, SWISS)).toMatchObject({ taxes: undefined, chargedAmount: undefined })
  // 0.375% is finer than what is kept: the tax stays, without its rate.
  expect(contentOf({ ...both, country: 'US', currency: 'USD' }, SWISS)).toMatchObject({
    lines: undefined,
    chargedAmount: null,
    taxes: [
      { label: 'State tax', rate: 400, amount: 212 },
      { label: 'MCTD surcharge', rate: null, amount: 20 },
    ],
  })
})

test('the people of a category that asks for none are not sent behind the back of the person', () => {
  const people = form({ attendees: ['Ada'], categoryId: 'meal' })
  expect(contentOf(people, SWISS).attendees).toEqual(['Ada'])
  expect(contentOf({ ...people, categoryId: 'office' }, SWISS).attendees).toEqual([])
})

test('a stored rate stands in its field as the locale writes it', () => {
  const [tax] = STORED.taxes
  const taxes = [{ ...tax, label: 'State tax', rate: 825, amount: 212 }]
  expect(formOf({ ...STORED, taxes }, SWISS).taxes[0]?.rate).toBe('8.25')
  const german = formOf({ ...STORED, taxes }, { ...SWISS, locale: 'de-DE' })
  expect(german.taxes[0]?.rate).toBe('8,25')
  expect(contentOf(german, SWISS).taxes).toMatchObject([{ rate: 825 }])
})

test('a stored expense makes a form that has nothing to save', () => {
  const again = formOf(STORED, SWISS)
  expect(again).toMatchObject({ charged: 5300, tip: 1000, taxes: [{ label: 'State tax', rate: '4', amount: 212 }] })
  const content = contentOf(again, SWISS)
  expect(changesBetween(content, contentOf(formOf(STORED, SWISS), SWISS))).toEqual({})
  expect(content).toMatchObject({ amount: 6771, chargedAmount: 5300, attendees: ['Ada', 'Dana Wells'] })

  const atHome: Expense = { ...STORED, country: 'CH', currency: 'CHF', rateSource: 'same', taxes: [] }
  // The VAT as printed is kept where it is not what the rate gives.
  const lines = [{ vatRate: 810, gross: 6771, vat: 508 }]
  expect(contentOf(formOf({ ...atHome, lines }, SWISS), SWISS).lines).toEqual(lines)
})

test('only what changed is sent, and every amount with another currency', () => {
  const before = contentOf(form({ amount: 1000, merchant: 'Kiosk' }), SWISS)
  expect(changesBetween(before, contentOf(form({ amount: 1000, merchant: 'Kiosk Bern' }), SWISS))).toEqual({
    merchant: 'Kiosk Bern',
  })
  // EUR 10.00 and JPY 1,000 are the same number, so the number alone would not tell.
  const yen = contentOf(form({ amount: 1000, merchant: 'Kiosk', currency: 'JPY' }), SWISS)
  expect(changesBetween(before, yen)).toMatchObject({ currency: 'JPY', amount: 1000, tip: null, chargedAmount: null })
  expect(changesBetween(before, yen)).toHaveProperty('lines')
})

test.each([
  ['8.1', 810],
  ['8,25 %', 825],
  ['20', 2000],
  ['8.100', 810],
  ['0.375', 'finer'],
  ['8.875', 'finer'],
  ['', null],
  ['eight', null],
  ['1000', null],
])('the rate %s is read as %s', (typed, rate) => {
  expect(parsePercent(typed)).toBe(rate)
})

test('a name that is not in Latin letters asks for a second one', () => {
  expect(['居酒屋 あおい灯り', 'Кафе', 'Aoi 灯り'].map(isOtherScript)).toEqual([true, true, true])
  expect(['Café Zürich & Søn', 'Bar 24/7', ''].map(isOtherScript)).toEqual([false, false, false])
})

test('a country proposes its currency, and every country can be chosen', () => {
  for (const [country, currency] of Object.entries(COUNTRIES)) expect(currencyOf(country), country).toBe(currency)
  expect(['US', 'JP', 'ZW', 'AQ'].map(currencyOf)).toEqual(['USD', 'JPY', 'ZWG', null])
  const countries = countriesIn('fr-FR')
  // Those of ISO 3166, and Kosovo.
  expect(countries).toHaveLength(250)
  expect(countries.find(({ code }) => code === 'DE')?.name).toBe('Allemagne')
  const proposed = countries.map(({ code }) => currencyOf(code)).filter((code) => code !== null)
  expect(proposed.filter((code) => !isCurrencyCode(code))).toEqual([])
})

test('a part that does not fit leaves what the server holds, while that still fits', () => {
  const held = contentOf(form({ amount: 6210, tip: 100, spentOn: '2026-03-01', merchant: 'Kiosk' }), SWISS)
  const lines = [line(0, 810, 5000), line(1, null)]
  const wrong = form({ amount: 6210, tip: 7000, spentOn: '0026-03-05', merchant: 'a://b', lines })
  expect(contentOf(wrong, SWISS, held)).toEqual(held)
  expect(leftOut(wrong, SWISS).sort()).toEqual(['lines', 'merchant', 'spentOn', 'tip'])
  // The stored line was about 62.10, and francs are not euros.
  expect(contentOf({ ...wrong, amount: 9000 }, SWISS, held).lines).toEqual([])
  expect(contentOf({ ...wrong, currency: 'EUR' }, SWISS, held)).toMatchObject({ lines: [], tip: null })
})

test('a proposal is not something that was typed, and a chosen rate is', () => {
  expect(leftOut(form({ amount: 100 }), { ...SWISS, standardRate: null })).toEqual([])
  expect(leftOut(form({ lines: [line(0, 810)] }), SWISS)).toEqual([])
  expect(leftOut(form({ lines: [line(0, 260)] }), SWISS)).toEqual(['lines'])
  expect(leftOut(form({ amount: 100, currency: null }), SWISS)).toEqual(['amount'])
})

test.each([
  ['Kiosk\u200b', 'Kiosk'],
  ['\u2066Kiosk\u2069\tBern', 'Kiosk Bern'],
  ['\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'],
  ['\u200b \u2060', null],
  ['\ufe0f', null],
])('what cannot be seen is taken out of a name, but for what letters need: %j', (typed, name) => {
  expect(textOf(typed)).toBe(name)
})

test('names, rates and amounts that the server refuses are problems of their own', () => {
  const long = 'a'.repeat(101)
  expect(problemsOf(form({ merchant: 'http:\u200b//a', amount: 1e14 }), SWISS)).toEqual({
    merchant: 'webAddress',
    amount: 'amountTooHigh',
  })
  expect(problemsOf(form({ merchant: '灯り', merchantLatin: 'a://b', lines: [line(0, 3001)] }), SWISS)).toEqual({
    merchantLatin: 'webAddress',
    lines: 'rateTooHigh',
  })
  const people = form({ categoryId: 'meal', attendees: ['Ada', long] })
  expect(problemsOf(people, SWISS)).toEqual({ attendees: 'nameTooLong' })
  expect(contentOf(people, SWISS).attendees).toEqual(['Ada'])
  const taxes = [
    { key: 0, label: long, rate: '', amount: 1 },
    { key: 1, label: 'City tax', rate: '', amount: 2 },
  ]
  const abroad = form({ country: 'US', currency: 'USD', amount: 100, taxes })
  expect(problemsOf(abroad, SWISS)).toEqual({ taxes: 'nameTooLong' })
  expect(contentOf(abroad, SWISS).taxes).toEqual([{ label: 'City tax', rate: null, amount: 2 }])
})

test('what the server holds is told without what a form would propose', () => {
  const unsplit: Expense = { ...STORED, country: 'CH', currency: 'CHF', rateSource: 'same', taxes: [], lines: [] }
  expect(heldOf(unsplit, SWISS)).toMatchObject({ lines: [], taxes: undefined, chargedAmount: undefined })
  // Without a policy, the form does not count who was at the table.
  expect(heldOf(STORED, SWISS)).toEqual({ ...contentOf(formOf(STORED, SWISS), SWISS), people: null })
})

// Japan, by the rates of the company: https://www.nta.go.jp/english/taxes/consumption_tax/01.htm
const JAPANESE: FormContext = { ...SWISS, home: 'JP', taxMode: 'rates', companyCurrency: 'JPY', standardRate: null }

test('a company that keeps its taxes as printed has them so at home too, and no lines', () => {
  const american: FormContext = { ...SWISS, home: 'US', taxMode: 'printed', companyCurrency: 'USD', standardRate: null }
  const taxes = [{ key: 0, label: 'Sales Tax', rate: '8.875', amount: 382 }]
  const spent = { ...blankForm('US', 'USD'), amount: 4690, taxes }
  expect(problemsOf(spent, american)).toEqual({})
  expect(leftOut(spent, american)).toEqual([])
  expect(contentOf(spent, american)).toMatchObject({
    lines: undefined,
    taxes: [{ label: 'Sales Tax', rate: null, amount: 382 }],
  })
  // Before the country is known, no rate is asked for either.
  expect(contentOf({ ...spent, country: null }, american)).toMatchObject({ lines: undefined })
  expect(leftOut({ ...blankForm('US', 'USD'), merchant: 'Diner' }, american)).toEqual([])
})

test('a rate above 30% is a slip of the keyboard where we know the rates, and can be right elsewhere', () => {
  const lines = [line(0, 4000)]
  expect(problemsOf(form({ amount: 1000, lines }), SWISS)).toEqual({ lines: 'rateTooHigh' })
  expect(problemsOf({ ...blankForm('JP', 'JPY'), amount: 1000, lines }, JAPANESE)).toEqual({})
  const above = { ...blankForm('JP', 'JPY'), amount: 1000, lines: [line(0, 10_001)] }
  expect(problemsOf(above, JAPANESE)).toEqual({ lines: 'rateTooHigh' })
})

test('an expense from before the company had rates gets the lines that its taxes explain, and saves them as new', () => {
  const taxes = [{ label: 'Tax', rate: 1000, amount: 100 }]
  const stored: Expense = {
    ...{ ...STORED, country: 'JP', currency: 'JPY', currencyDigits: 0, amount: 1100, tip: null, taxes },
    lines: [{ vatRate: 0, gross: 1100, vat: 0 }],
  }
  const opened = formOf(stored, JAPANESE)
  expect(opened.lines).toEqual([{ key: 0, rate: 1000, gross: 1100, vat: 'calculated' }])
  // JPY 1,100 at 10% holds 100.
  expect(changesBetween(heldOf(stored, JAPANESE), contentOf(opened, JAPANESE))).toMatchObject({
    lines: [{ vatRate: 1000, gross: 1100, vat: 100 }],
  })
  // Nobody chose the line at 0% that stands beside the taxes: whoever chooses it now has to send it.
  const without = { ...opened, lines: [line(0, 0)] }
  expect(changesBetween(heldOf(stored, JAPANESE), contentOf(without, JAPANESE)).lines).toEqual([
    { vatRate: 0, gross: 1100, vat: 0 },
  ])
  // A tax without a rate explains nothing.
  const unexplained = { ...stored, taxes: [{ label: 'Tax', rate: null, amount: 100 }] }
  expect(formOf(unexplained, JAPANESE).lines).toEqual([{ key: 0, rate: null, gross: null, vat: 'calculated' }])
})

test('while a field asks which amount is meant, its part is left out and what the server holds of it stays', () => {
  const held = heldOf({ ...STORED, country: 'US' }, SWISS)
  const asked = (part: Question['part'], parts: Partial<Form>) => ({
    ...formOf(STORED, SWISS),
    ...parts,
    ...asking(part, 'x', true)(form()),
  })
  const tip = asked('tip', { tip: null })
  expect(problemsOf(tip, SWISS)).toEqual({ tip: 'twoAmounts' })
  expect(leftOut(tip, SWISS)).toEqual(['tip'])
  expect(contentOf(tip, SWISS, held).tip).toBe(1000)
  expect(contentOf(asked('companyAmount', { charged: null }), SWISS, held).chargedAmount).toBe(5300)
  expect(contentOf(asked('taxes', { taxes: [] }), SWISS, held).taxes).toEqual(held.taxes)

  // Each field asks for itself.
  const two = { ...form(), ...asking('lines', '1 vat', true)({ ...form(), ...asking('lines', '0 vat', true)(form()) }) }
  expect(two.questions).toHaveLength(2)
  expect(asking('lines', '0 vat', false)(two).questions).toEqual([{ part: 'lines', field: '1 vat' }])
})

test('the VAT that is asked about is not replaced by the one of the rate', () => {
  const home = { ...form({ amount: 6210 }), ...asking('lines', '0 vat', true)(form()) }
  expect(problemsOf(home, SWISS)).toEqual({ lines: 'twoAmounts' })
  expect(contentOf(home, SWISS).lines).toEqual([])
})

const COUNTING: FormContext = { ...SWISS, countsPeople: new Set(['meal']) }

test('a number of nights is whole, from 1 to 366', () => {
  expect(['1', ' 12 ', '366', '007'].map(parseNights)).toEqual([1, 12, 366, 7])
  expect(['0', '367', '1.5', '-1', 'two', '1e2'].map(parseNights)).toEqual(Array(6).fill('unclear'))
  expect(['', ' '].map(parseNights)).toEqual([null, null])
})

test('what an expense says for the policy comes back as the server has it', () => {
  const facts: Partial<Expense> = {
    ...{ meal: 'dinner', people: 2, nights: 3, city: 'Zurich', cityId: 2657896, travelsBy: 'flight' },
    ...{ fromCity: 'Geneva', fromCityId: 2660646, toCity: 'Springfield', toCityId: null },
    ...{ bookedOn: '2026-02-01', departsOn: '2026-09-15' },
  }
  const stored: Expense = { ...STORED, ...facts }
  const content = contentOf(formOf(stored, COUNTING), COUNTING, heldOf(stored, COUNTING))
  expect(content).toMatchObject(facts)
  expect(changesBetween(heldOf(stored, COUNTING), content)).toEqual({})
})

test('without a policy nothing of it is sent, neither for a new expense nor for a stored one', () => {
  const names = ['meal', 'people', 'nights', 'city', 'cityId', 'travelsBy', 'fromCity', 'toCityId', 'departsOn']
  const sent = changesBetween({} as ReturnType<typeof contentOf>, contentOf(form({ merchant: 'Diner' }), SWISS))
  expect(Object.keys(sent).filter((name) => names.includes(name))).toEqual([])
  expect(changesBetween(heldOf(STORED, SWISS), contentOf(formOf(STORED, SWISS), SWISS))).toEqual({})
})

test('a city goes with its number, also when only one of the two is another one', () => {
  const stored: Expense = { ...STORED, city: 'Zurich', cityId: 2657896 }
  const change = (parts: Partial<Form>) =>
    changesBetween(heldOf(stored, SWISS), contentOf({ ...formOf(stored, SWISS), ...parts }, SWISS))
  expect(change({ city: 'Genf', cityId: 2660646 })).toEqual({ city: 'Genf', cityId: 2660646 })
  expect(change({ city: 'Zürich', cityId: 2657896 })).toEqual({ city: 'Zürich', cityId: 2657896 })
  expect(change({ city: 'Hinterdorf', cityId: null })).toEqual({ city: 'Hinterdorf', cityId: null })
  expect(change({ city: ' ', cityId: null })).toEqual({ city: null, cityId: null })
  const at = (city: string, cityId: number | null) => contentOf(form({ city, cityId }), SWISS)
  const geneva = { city: 'Geneva', cityId: 2660646 }
  expect(changesBetween(at('', null), at('Geneva', 2660646))).toEqual(geneva)
  // One that was typed is then chosen from the list.
  expect(changesBetween(at('Geneva', null), at('Geneva', 2660646))).toEqual(geneva)
})

test('the people at the table are those who are named, where the policy counts them', () => {
  const peopleOf = (attendees: string[], context = COUNTING) =>
    contentOf(form({ categoryId: 'meal', attendees }), context).people
  expect(peopleOf(['Ada'])).toBe(1)
  expect(peopleOf(['Ada', 'Dana Wells', ' '])).toBe(2)
  // Nobody is named: that is not known, and no meal without anybody.
  expect(peopleOf([])).toBeNull()
  expect(peopleOf(['Ada'], SWISS)).toBeUndefined()
})

test('a number of people from elsewhere stays until the names change', () => {
  const stored: Expense = { ...STORED, people: 12 }
  const held = heldOf(stored, COUNTING)
  const now = formOf(stored, COUNTING)
  expect(contentOf(now, COUNTING, held).people).toBe(12)
  expect(contentOf({ ...now, attendees: ['Ada', 'Dana Wells', 'Paul'] }, COUNTING, held).people).toBe(3)
  // One from before the policy has names and no number.
  expect(contentOf(now, COUNTING, { ...held, people: null }).people).toBe(2)
})

test('a fact that cannot be right is said, and what the server has of it stays', () => {
  const stored: Expense = { ...STORED, nights: 2, departsOn: '2026-04-01', bookedOn: '2026-02-01' }
  const wrong = {
    ...formOf(stored, SWISS),
    nights: 'unclear',
    departsOn: '0026-04-02',
    bookedOn: '2026-03-11',
  } as const
  expect(problemsOf(wrong, SWISS)).toMatchObject({
    ...{ nights: 'nightsUnclear', departsOn: 'yearUnclear', bookedOn: 'bookedInFuture' },
  })
  expect(leftOut(wrong, SWISS)).toEqual(expect.arrayContaining(['nights', 'departsOn', 'bookedOn']))
  expect(contentOf(wrong, SWISS, heldOf(stored, SWISS))).toMatchObject({
    ...{ nights: 2, departsOn: '2026-04-01', bookedOn: '2026-02-01' },
  })
  // A departure can be to come.
  expect(problemsOf(form({ departsOn: '2027-01-02' }), SWISS).departsOn).toBeUndefined()
})
