import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parseEcb } from '../src/rates/ecb.ts'
import { RatesUnreadable } from '../src/rates/rates.ts'

const read = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', 'ecb', name), 'utf8')
const daily = read('daily.xml')
const history = read('hist-90d.xml')

const worth = (published: ReturnType<typeof parseEcb>, day: string, currency: string) =>
  published.find((entry) => entry.day === day)?.rates.find((rate) => rate.currency === currency)?.perEuro

test('the daily file gives one day, with each rate as it was published', () => {
  const published = parseEcb(daily)
  expect(published.map((entry) => [entry.day, entry.rates.length])).toEqual([['2026-12-24', 29]])
  expect(worth(published, '2026-12-24', 'CHF')).toBe('0.9249')
  expect(worth(published, '2026-12-24', 'CZK')).toBe('24.493')
  expect(worth(published, '2026-12-24', 'SEK')).toBe('11.2380')
})

test('a file of several days gives them from the last to the first, without the weekend', () => {
  const published = parseEcb(history)
  expect(published.map((entry) => entry.day)).toEqual([
    '2026-12-24',
    '2026-12-23',
    '2026-12-22',
    '2026-12-21',
    '2026-12-18',
    '2026-12-17',
    '2026-12-16',
    '2026-12-15',
    '2026-12-14',
  ])
  expect(worth(published, '2026-12-24', 'CZK')).toBe('24.493')
  expect(worth(published, '2026-12-18', 'CHF')).toBe('0.9293')
})

const CHF = "<Cube currency='CHF' rate='0.9249'/>"

test.each<[string, string]>([
  ['nothing', ''],
  ['a page instead of the file', '<!DOCTYPE html><html><body>Down for maintenance</body></html>'],
  ['a file that was cut short', daily.slice(0, 900)],
  ['something after the end', `${daily}<Cube/>`],
  ['another sender', daily.replace('European Central Bank', 'Another Bank')],
  ['a document type, which could declare entities', daily.replace('<gesmes:Envelope', '<!DOCTYPE x><gesmes:Envelope')],
  ['a comment between two rates', daily.replace(CHF, `<!-- -->${CHF}`)],
  ['a rate that is not a number', daily.replace(CHF, "<Cube currency='CHF' rate='N/A'/>")],
  ['a rate with a comma', daily.replace(CHF, "<Cube currency='CHF' rate='0,9249'/>")],
  ['a rate with an exponent', daily.replace(CHF, "<Cube currency='CHF' rate='9.2e-1'/>")],
  ['a negative rate', daily.replace(CHF, "<Cube currency='CHF' rate='-0.9249'/>")],
  ['a rate of zero', daily.replace(CHF, "<Cube currency='CHF' rate='0.0000'/>")],
  ['more decimals than are stored', daily.replace(CHF, "<Cube currency='CHF' rate='0.92490000001'/>")],
  ['a currency that is not a code', daily.replace(CHF, "<Cube currency='chf' rate='0.9249'/>")],
  ['a currency twice', daily.replace(CHF, CHF + CHF)],
  ['a rate of the euro', daily.replace(CHF, "<Cube currency='EUR' rate='1'/>")],
  ['an attribute that is new', daily.replace(CHF, "<Cube currency='CHF' rate='0.9249' multiplier='100'/>")],
  ['a day that does not exist', daily.replace('2026-12-24', '2026-02-30')],
  ['a day without a rate', daily.replace(/<Cube currency.*\/>/gs, '')],
  ['a day twice', history.replace('2026-12-23', '2026-12-24')],
  ['days in another order', history.replace('2026-12-23', '2026-12-25')],
])('a file with %s is refused whole', (_what, xml) => {
  expect(() => parseEcb(xml)).toThrow(RatesUnreadable)
})
