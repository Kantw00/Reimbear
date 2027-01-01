import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isCurrencyInForce } from '@reimbear/core'
import { expect, test } from 'vitest'
import { parseInforEuro } from '../src/rates/inforeuro.ts'
import { RatesUnreadable } from '../src/rates/rates.ts'

const read = (file: string) => readFileSync(join(import.meta.dirname, 'fixtures', 'inforeuro', file), 'utf8')
const december = read('2026-12.json')

test('a month gives its rates on its first day, without the euro itself', () => {
  const [month, ...others] = parseInforEuro(december, '2026-12')
  expect(others).toEqual([])
  expect(month?.day).toBe('2026-12-01')
  expect(Object.fromEntries((month?.rates ?? []).map(({ currency, perEuro }) => [currency, perEuro]))).toEqual({
    CHF: '0.9157',
    CZK: '24.435',
    EGP: '60.13207',
    GBP: '0.83504',
    IRR: '2139198.6606',
    JPY: '174.81',
    KWD: '0.33846',
    USD: '1.0957',
    VND: '28304.67025',
  })
})

/** The file with other rows, each with a code and a value. */
const rows = (...values: [unknown, unknown][]) =>
  JSON.stringify(values.map(([isoA3Code, value]) => ({ country: 'Somewhere', isoA3Code, value, comment: null })))

test('a currency without a rate is left out', () => {
  expect(parseInforEuro(rows(['EUR', 1], ['KPW', null], ['CHF', 0.9157]), '2026-12')).toEqual([
    { day: '2026-12-01', rates: [{ currency: 'CHF', perEuro: '0.9157' }] },
  ])
})

test('a month with a rate that has too many digits keeps its other rates', () => {
  const [month] = parseInforEuro(read('2020-07.json'), '2020-07')
  const rates = Object.fromEntries((month?.rates ?? []).map(({ currency, perEuro }) => [currency, perEuro]))
  expect(rates).toMatchObject({ KWD: '0.34721' })
  expect(Object.keys(rates).sort()).toEqual(['CHF', 'KWD', 'USD', 'VES'])
})

test.each([
  ['too large to store', '1e21'],
  // The dollar of Zimbabwe in February 2009.
  ['with too many digits before the point', '45000000000000000'],
  ['too large for a number', '1e400'],
  ['too small to store', '1e-11'],
  ['with more decimals than the table has', '0.12345678901'],
  ['with more digits than a number holds exactly', '0.12345678901234567'],
])('a rate %s leaves out its currency only', (_what, value) => {
  const json = `[{"isoA3Code":"ZWR","value":${value}},{"isoA3Code":"CHF","value":0.9157}]`
  expect(parseInforEuro(json, '2026-12')).toEqual([
    { day: '2026-12-01', rates: [{ currency: 'CHF', perEuro: '0.9157' }] },
  ])
})

test('a currency listed for two countries counts once, if both rows agree', () => {
  expect(parseInforEuro(rows(['USD', 1.0957], ['USD', 1.0957]), '2026-12')[0]?.rates).toHaveLength(1)
  expect(() => parseInforEuro(rows(['USD', 1.0957], ['USD', 1.0958]), '2026-12')).toThrow(RatesUnreadable)
  expect(() => parseInforEuro(rows(['USD', 1.0957], ['USD', 1e21]), '2026-12')).toThrow(RatesUnreadable)
})

test.each<[string, string]>([
  ['nothing', ''],
  ['a page instead of the file', '<!DOCTYPE html>'],
  ['a file that was cut short', december.slice(0, 900)],
  ['an error instead of the rows', '{"code":5,"message":"No rates published for period 2027/6"}'],
  ['no row', '[]'],
  ['no rate', rows(['KPW', null])],
  ['a row that is not an object', '[null]'],
  ['a rate as a text', rows(['CHF', '0.9157'], ['USD', 1.0957])],
  ['no value at all', rows(['CHF', undefined], ['USD', 1.0957])],
  ['a rate of zero', rows(['CHF', 0], ['USD', 1.0957])],
  ['a negative rate', rows(['CHF', -0.9157], ['USD', 1.0957])],
  ['no rate that can be stored', rows(['EUR', 1], ['CHF', 1e21])],
  ['a currency that is not a code', rows(['Franc', 0.9157], ['USD', 1.0957])],
  ['a euro that is not worth one euro', rows(['EUR', 1.0957], ['USD', 1])],
  ['a euro too large to store', rows(['EUR', 1e21], ['USD', 1])],
])('a file with %s is refused whole', (_what, json) => {
  expect(() => parseInforEuro(json, '2026-12')).toThrow(RatesUnreadable)
})

test('every name of the file is a currency of ISO 4217 in force, and ZIG is the one that it calls ZWG', () => {
  const all = read('2026-12-all.json')
  const names = (JSON.parse(all) as { isoA3Code: string }[]).map(({ isoA3Code }) => isoA3Code)
  expect(names).toHaveLength(152)
  expect(names.filter((name) => !isCurrencyInForce(name))).toEqual(['ZIG'])

  const rates = parseInforEuro(all, '2026-12')[0]?.rates ?? []
  // Without the euro itself.
  expect(rates).toHaveLength(151)
  expect(rates.filter(({ currency }) => !isCurrencyInForce(currency))).toEqual([])
  expect(rates).toContainEqual({ currency: 'ZWG', perEuro: '29.26653' })
})

test('a currency with both of its names counts once, and only if they agree', () => {
  const [month] = parseInforEuro(rows(['ZIG', 29.26653], ['ZWG', 29.26653]), '2026-12')
  expect(month?.rates).toEqual([{ currency: 'ZWG', perEuro: '29.26653' }])
  expect(() => parseInforEuro(rows(['ZIG', 29.26653], ['ZWG', 30]), '2026-12')).toThrow(RatesUnreadable)
})
