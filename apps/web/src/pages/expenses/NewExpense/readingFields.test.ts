import { expect, test } from 'vitest'
import type { ReadingFields } from '../../../expenses/reading/useReading.ts'
import { blankForm, type Form, linesOf } from './form.ts'
import { compare, type FillContext, type FormField, proposalOf } from './readingFields.ts'

const sure = <T>(value: T) => ({ value, certain: true })
const MEAL = 'meal'
const context: FillContext & { standardRate: number } = {
  standardRate: 810,
  home: 'CH',
  companyCurrency: 'CHF',
  locale: 'de-CH',
  categories: [
    { id: MEAL, archived: false },
    { id: 'fax', archived: true },
  ],
  asksWho: new Set([MEAL]),
  person: 'Ada',
}
const BERN: ReadingFields = {
  merchant: sure('Bistro Gleis Sieben'),
  merchantLatin: null,
  country: sure('CH'),
  date: sure('2026-03-05'),
  datePrinted: '5.3.26',
  total: sure(10810),
  currency: sure('CHF'),
  taxes: sure([{ label: 'MWST', rate: 810, amount: 810 }]),
  tip: sure(0),
  kind: sure('meal' as const),
  language: 'de',
  categoryId: MEAL,
}
const NEW_YORK: ReadingFields = {
  ...BERN,
  merchant: sure('Lantern Street Diner'),
  country: sure('US'),
  total: sure(6771),
  currency: sure('USD'),
  taxes: sure([
    { label: 'State tax', rate: 400, amount: 212 },
    { label: 'City tax', rate: null, amount: 239 },
  ]),
  tip: sure(1000),
}

const blank = (patch: Partial<Form> = {}): Form => ({ ...blankForm('CH', 'CHF'), ...patch })
/** What fills itself in when these fields were touched. */
const fill = (read: ReadingFields, form = blank(), touched: FormField[] = [], filled: FormField[] = []) =>
  proposalOf(read, form, { touched: new Set(touched), filled: new Set(filled), busy: null }, context)
/** What fills itself in while the person is in this field. */
const fillAround = (busy: FormField, read: ReadingFields) =>
  proposalOf(read, blank(), { touched: new Set(), filled: new Set(), busy }, context).names

test('an empty form takes what was read at home, and its taxes become lines of VAT', () => {
  const { patch, names } = fill(BERN)
  expect(patch).toMatchObject({
    merchant: 'Bistro Gleis Sieben',
    spentOn: '2026-03-05',
    amount: 10810,
    categoryId: MEAL,
    attendees: ['Ada'],
  })
  // CHF 8.10 at 8.1% was taken from CHF 108.10.
  expect(linesOf(blank(patch), 260)).toMatchObject([{ rate: 810, gross: 10810, vat: 810 }])
  // No tip on the receipt is no tip in the form, and the country was right already.
  expect(names).toEqual(['merchant', 'date', 'total', 'taxes', 'kind'])
})

test('abroad the taxes stay as they are printed, beside the tip', () => {
  const { patch } = fill(NEW_YORK)
  expect(patch).toMatchObject({ country: 'US', currency: 'USD', amount: 6771, tip: 1000 })
  expect(patch.taxes).toEqual([
    { key: 0, label: 'State tax', rate: '4', amount: 212 },
    { key: 1, label: 'City tax', rate: '', amount: 239 },
  ])
  expect(patch.lines).toBeUndefined()
})

test('nothing that was typed is replaced, and nothing that was emptied by hand is filled', () => {
  const form = blank({ merchant: 'Kiosk', amount: null })
  const { patch } = fill(BERN, form, ['merchant', 'total'])
  expect(patch).not.toHaveProperty('merchant')
  expect(patch).not.toHaveProperty('amount')
  // The lines divide the amount that was read, which the form does not have.
  expect(patch).not.toHaveProperty('lines')
  expect(patch).toHaveProperty('spentOn')
})

test('an amount that was typed keeps the currency in which it was typed', () => {
  const { patch } = fill(NEW_YORK, blank({ amount: 5000 }), ['total'])
  expect(patch).not.toHaveProperty('currency')
  expect(patch).not.toHaveProperty('amount')
})

test('an amount that cannot be read yet keeps its currency too, and what is typed for a tax or a tip its place', () => {
  expect(fill(NEW_YORK, blank(), ['total']).names).toEqual(['merchant', 'date', 'country', 'kind'])
  expect(fill(NEW_YORK, blank(), ['taxes']).names).toEqual(['merchant', 'date', 'currency', 'total', 'tip', 'kind'])
  expect(fill(NEW_YORK, blank(), ['tip']).names).toEqual(['merchant', 'date', 'kind'])
})

test('the field in which the person is stays as it is, with what depends on it', () => {
  expect(fillAround('total', BERN)).toEqual(['merchant', 'date', 'kind'])
  expect(fillAround('country', BERN)).toEqual(['merchant', 'date', 'total', 'taxes', 'kind'])
  // The taxes of another country are no lines of VAT at home.
  expect(fillAround('country', NEW_YORK)).toEqual(['merchant', 'date', 'currency', 'total', 'tip', 'kind'])
  // The country would take the field away.
  expect(fillAround('taxes', NEW_YORK)).toEqual(['merchant', 'date', 'currency', 'total', 'tip', 'kind'])
})

test('an amount that was read never lands in another currency', () => {
  const yen = { ...NEW_YORK, country: sure('JP'), currency: sure('JPY'), total: sure(2400), tip: sure(100) }
  const { patch } = fill(yen, blank({ currency: 'EUR' }), ['currency'])
  expect(patch).toMatchObject({ country: 'JP' })
  for (const part of ['amount', 'taxes', 'tip', 'currency']) expect(patch).not.toHaveProperty(part)
})

test('lines of VAT that were typed keep the expense at home', () => {
  const form = blank({ lines: [{ key: 0, rate: 260, gross: null, vat: 'calculated' }] })
  const { patch } = fill(NEW_YORK, form, ['taxes'])
  expect(patch).not.toHaveProperty('country')
  expect(patch).not.toHaveProperty('taxes')
})

test('what the server would refuse stays on the receipt', () => {
  const strange: ReadingFields = {
    ...BERN,
    country: { value: 'XX', certain: false },
    currency: { value: 'QQQ', certain: false },
    total: { value: -100, certain: false },
    taxes: { value: [{ label: 'MWST', rate: -810, amount: -8 }], certain: false },
    tip: { value: -1, certain: false },
    categoryId: 'fax',
  }
  expect(fill(strange).names).toEqual(['merchant', 'date'])
})

test('taxes that do not explain the total are left to the person', () => {
  expect(fill({ ...BERN, taxes: sure([{ label: 'MWST', rate: null, amount: 810 }]) }).patch).not.toHaveProperty('lines')
})

test('a sharper photo corrects what the first one filled in, and not what was typed', () => {
  const first = fill(BERN)
  const form = blank({ ...first.patch, merchant: 'Typed since' })
  const second = { ...BERN, merchant: sure('Bistro Gleis 7'), date: sure('2026-03-06') }
  expect(fill(second, form, ['merchant'], first.names).patch).toMatchObject({ spentOn: '2026-03-06' })
  expect(fill(second, form, ['merchant'], first.names).patch).not.toHaveProperty('merchant')
})

test('each field is compared with what was read', () => {
  const form = blank({ ...fill(NEW_YORK).patch, spentOn: null, merchant: 'Diner', tip: null })
  expect(compare(NEW_YORK, form, context)).toMatchObject({
    merchant: 'other',
    date: 'empty',
    country: 'same',
    total: 'same',
    taxes: 'same',
    tip: 'empty',
    kind: 'same',
  })
})

test('the rate that the form proposes by itself was not typed by anyone', () => {
  const read = { ...BERN, taxes: sure([{ label: 'MWST', rate: null, amount: 12 }]) }
  expect(compare(read, blank({ amount: 10810 }), context).taxes).toBe('empty')
  const typed = blank({ amount: 10810, lines: [{ key: 0, rate: 260, gross: null, vat: 'calculated' }] })
  expect(compare(read, typed, context).taxes).toBe('other')
})

test('a company that keeps its taxes as printed has them so from a receipt at home', () => {
  const hands = { touched: new Set<FormField>(), filled: new Set<FormField>(), busy: null }
  const american = { ...context, home: 'US', taxMode: 'printed' as const, companyCurrency: 'USD' }
  const start = blankForm('US', 'USD')
  const { patch } = proposalOf(NEW_YORK, start, hands, american)
  expect(patch).not.toHaveProperty('lines')
  expect(patch.taxes).toMatchObject([
    { label: 'State tax', rate: '4', amount: 212 },
    { label: 'City tax', rate: '', amount: 239 },
  ])
  expect(compare(NEW_YORK, { ...start, ...patch }, american).taxes).toBe('same')
})
