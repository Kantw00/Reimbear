import { readFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { businessTasks } from '../src/business/register.ts'
import { loadConfig } from '../src/config.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { exchangeRate } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { type Answer, download, fetchTasks, ratesFetcher } from '../src/rates/fetch.ts'
import { crossRate, rateFor, wantedDays } from '../src/rates/rates.ts'
import { seedAccess } from './support/access.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, 'fixtures', path), 'utf8')
const files = {
  daily: read('ecb/daily.xml'),
  recent: read('ecb/hist-90d.xml'),
  december: read('inforeuro/2026-12.json'),
  july2020: read('inforeuro/2020-07.json'),
  notPublished: read('inforeuro/not-published.json'),
}

const DAILY = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'
const RECENT = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'
const HISTORY = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml'
const month = (year: number, number: number) =>
  `https://ec.europa.eu/budg/inforeuro/api/public/monthly-rates?year=${year}&month=${number}`

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let people: Awaited<ReturnType<typeof seedAccess>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  people = await seedAccess(superDb)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  // Only the date: the timers of the database driver and of the server keep running.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00Z') })
  wantedDays.clear()
  await superDb.execute(sql`truncate ref.exchange_rate`)
})
afterEach(() => void vi.useRealTimers())

const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)

const rate = (from: string, to: string, day: string) =>
  withCompany(server.deps.db, people.companies.A, (tx) => rateFor(tx, { from, to, day }))

type Row = typeof exchangeRate.$inferInsert
const store = (source: Row['source'], day: string, perEuro: Record<string, string>) =>
  superDb
    .insert(exchangeRate)
    .values(Object.entries(perEuro).map(([currency, value]) => ({ source, day, currency, perEuro: value })))

const storedDays = async (source: Row['source']) => {
  const rows = await superDb.execute<{ day: string }>(
    sql`select distinct day::text from ref.exchange_rate where source = ${source} order by day`,
  )
  return rows.rows.map((row) => row.day)
}

/** The two sources, as far as `answers` has them: a text, a whole answer, or an error. The others are down. */
function sources(answers: Record<string, string | Answer | Error>) {
  const asked: string[] = []
  const run = ratesFetcher(server.deps.db, async (url) => {
    asked.push(url)
    const answer = answers[url] ?? new Error('The source is down')
    if (answer instanceof Error) throw answer
    return typeof answer === 'string' ? { status: 200, text: answer } : answer
  })
  /** One pass, and the addresses that it asked for. */
  const pass = async () => {
    asked.length = 0
    await run()
    return [...asked]
  }
  return { answers, asked, pass }
}

const usual = () => ({ [DAILY]: files.daily, [RECENT]: files.recent, [month(2026, 12)]: files.december })

/** A file of the European Central Bank with one rate a day. */
const ecbFile = (days: Record<string, string>) => {
  const head = files.recent.slice(0, files.recent.indexOf('<Cube time'))
  const cubes = Object.entries(days).map(
    ([day, chf]) => `<Cube time="${day}"><Cube currency="CHF" rate="${chf}"/></Cube>`,
  )
  return `${head}${cubes.join('')}</Cube></gesmes:Envelope>`
}
const monthFile = (chf: number) => JSON.stringify([{ isoA3Code: 'CHF', value: chf }])

describe('a cross rate', () => {
  test.each([
    // Worked by hand: 24.493 / 0.9249 = 26.481781814…
    ['0.9249', '24.493', '26.48178181'],
    // 28304.67025 / 0.33846 = 83627.814955…
    ['0.33846', '28304.67025', '83627.81496'],
    // 0.33846 / 28304.67025 = 0.00001195774397…
    ['28304.67025', '0.33846', '0.00001195774397'],
    ['1', '0.9249', '0.9249'],
    ['1.0000000000', '24.4930000000', '24.493'],
    ['3', '1', '0.3333333333'],
    ['3', '2', '0.6666666667'],
    ['24.493', '24.493', '1'],
    // Rounding can carry into a digit more.
    ['1', '9.99999999996', '10'],
    ['1', '12345678905', '12345678910'],
  ])('from %s to %s per euro is %s, with ten significant digits', (from, to, expected) => {
    expect(crossRate(from, to)).toBe(expected)
  })

  test.each([
    ['0', '1'],
    ['1', '0'],
    ['-1', '1'],
    ['1', '1e3'],
  ])('from %s to %s is refused', (from, to) => {
    expect(() => crossRate(from, to)).toThrow(RangeError)
  })
})

describe('the rate of a day', () => {
  test('comes from the European Central Bank, crossed through the euro on the same day', async () => {
    await sources(usual()).pass()
    const day = { day: '2026-12-24', source: 'ecb' }
    expect(await rate('EUR', 'CHF', '2026-12-24')).toEqual({ rate: '0.9249', ...day })
    expect(await rate('EUR', 'CZK', '2026-12-24')).toEqual({ rate: '24.493', ...day })
    expect(await rate('CHF', 'CZK', '2026-12-24')).toEqual({ rate: '26.48178181', ...day })
    // 1 / 0.9249 = 1.08119796734…
    expect(await rate('CHF', 'EUR', '2026-12-24')).toEqual({ rate: '1.081197967', ...day })
  })

  test('comes whole from the Commission when the Bank lacks one of the two', async () => {
    await sources(usual()).pass()
    const december = { day: '2026-12-01', source: 'ec-monthly' }
    expect(await rate('EUR', 'KWD', '2026-12-24')).toEqual({ rate: '0.33846', ...december })
    expect(await rate('EUR', 'VND', '2026-12-24')).toEqual({ rate: '28304.67025', ...december })
    expect(await rate('EUR', 'EGP', '2026-12-24')).toEqual({ rate: '60.13207', ...december })
    // 0.9157 / 60.13207 = 0.015228146977…, with the franc of the Commission and not the 0.9249 of the Bank.
    expect(await rate('EGP', 'CHF', '2026-12-24')).toEqual({ rate: '0.01522814698', ...december })
  })

  test('is null for a currency without an official rate, and for what is no currency', async () => {
    await sources(usual()).pass()
    expect(await rate('KPW', 'EUR', '2026-12-24')).toBeNull()
    expect(await rate('ZZZ', 'EUR', '2020-01-15')).toBeNull()
    expect(await rate('CHF', 'EUR', '1998-12-31')).toBeNull()
    expect([...wantedDays]).toEqual([])
  })

  test('of a Sunday is the one of the Friday', async () => {
    await sources(usual()).pass()
    expect(await rate('EUR', 'CHF', '2026-12-20')).toEqual({ rate: '0.9293', day: '2026-12-18', source: 'ecb' })
  })

  test('goes back seven days, and after eight falls back on the month', async () => {
    await store('ecb', '2026-12-10', { CHF: '0.93' })
    await store('ec-monthly', '2026-12-01', { CHF: '0.9157' })
    expect(await rate('EUR', 'CHF', '2026-12-17')).toEqual({ rate: '0.93', day: '2026-12-10', source: 'ecb' })
    expect(await rate('EUR', 'CHF', '2026-12-18')).toEqual({ rate: '0.9157', day: '2026-12-01', source: 'ec-monthly' })
  })

  test('is not taken from an earlier day when the last one lacks the currency', async () => {
    await store('ecb', '2026-12-10', { CHF: '0.93', RUB: '90' })
    await store('ecb', '2026-12-11', { CHF: '0.94' })
    await store('ec-monthly', '2026-12-01', { RUB: '91' })
    expect(await rate('EUR', 'RUB', '2026-12-11')).toMatchObject({ rate: '91', source: 'ec-monthly' })
  })

  test('takes the month before only while the month itself may not be published', async () => {
    vi.setSystemTime(new Date('2027-01-01T08:00:00Z'))
    await store('ec-monthly', '2026-12-01', { KWD: '0.33846' })
    await store('ec-monthly', '2026-10-01', { KWD: '0.35' })
    expect(await rate('EUR', 'KWD', '2027-01-01')).toMatchObject({ rate: '0.33846', day: '2026-12-01' })
    // November was published long ago and was not fetched yet: October is not an answer.
    expect(await rate('EUR', 'KWD', '2026-11-15')).toBeNull()
    expect([...wantedDays]).toContain('2026-11-15')
  })
})

describe('what is fetched', () => {
  test('90 days at the first start, then the daily file every hour, and a month once', async () => {
    const { pass } = sources(usual())
    expect(await pass()).toEqual([DAILY, RECENT, month(2026, 12)])
    expect(await storedDays('ecb')).toHaveLength(9)
    later(1)
    expect(await pass()).toEqual([])
    later(60)
    expect(await pass()).toEqual([DAILY])
  })

  test('the next day alone, and 90 days again after a gap', async () => {
    const source = sources(usual())
    await source.pass()
    vi.setSystemTime(new Date('2026-12-28T16:00:00Z'))
    source.answers[DAILY] = ecbFile({ '2026-12-25': '0.92' })
    expect(await source.pass()).toEqual([DAILY])
    vi.setSystemTime(new Date('2026-12-31T16:00:00Z'))
    source.answers[DAILY] = ecbFile({ '2026-12-31': '0.95' })
    source.answers[RECENT] = ecbFile({ '2026-12-31': '0.95', '2026-12-30': '0.94', '2026-12-24': '0.9249' })
    expect(await source.pass()).toEqual([DAILY, RECENT])
    expect(await rate('EUR', 'CHF', '2026-12-30')).toMatchObject({ rate: '0.94' })
  })

  test('the whole history after a gap that the 90 days do not cover', async () => {
    await store('ecb', '2026-06-01', { CHF: '0.90' })
    const history = ecbFile({ '2026-12-24': '0.9249', '2026-08-03': '0.91', '1999-01-04': '1.6168' })
    const source = sources({ ...usual(), [HISTORY]: history })
    expect(await source.pass()).toEqual([DAILY, RECENT, HISTORY, month(2026, 12)])
    expect(await rate('EUR', 'CHF', '2026-08-03')).toMatchObject({ rate: '0.91' })
  })

  test('an old day, by the pass after it was asked for', async () => {
    const source = sources({
      ...usual(),
      [HISTORY]: ecbFile({ '2026-12-24': '0.9249', '2020-03-05': '1.0647', '1999-01-04': '1.6168' }),
      [month(2020, 3)]: monthFile(1.0633),
    })
    await source.pass()
    expect(await rate('EUR', 'CHF', '2020-03-06')).toBeNull()
    later(1)
    expect(await source.pass()).toEqual([HISTORY, month(2020, 3)])
    expect(await rate('EUR', 'CHF', '2020-03-06')).toEqual({ rate: '1.0647', day: '2020-03-05', source: 'ecb' })
    later(1)
    expect(await source.pass()).toEqual([])
    // The history is there: another old day needs its month only, and a month that has no rates is not asked again.
    source.answers[month(2021, 5)] = { status: 500, text: files.notPublished }
    expect(await rate('EUR', 'CHF', '2021-05-20')).toBeNull()
    expect(await source.pass()).toEqual([month(2021, 5)])
    expect(await rate('EUR', 'CHF', '2021-05-20')).toBeNull()
    later(1)
    expect(await source.pass()).toEqual([])
  })

  test('an old month once, although one of its rates has too many digits to be stored', async () => {
    const source = sources({
      ...usual(),
      [HISTORY]: ecbFile({ '2026-12-24': '0.9249', '2020-07-15': '1.0787', '1999-01-04': '1.6168' }),
      [month(2020, 7)]: files.july2020,
    })
    await source.pass()
    expect(await rate('EUR', 'KWD', '2020-07-15')).toBeNull()
    later(1)
    expect(await source.pass()).toEqual([HISTORY, month(2020, 7)])
    expect([...wantedDays]).toEqual([])
    const july = { day: '2020-07-01', source: 'ec-monthly' }
    expect(await rate('EUR', 'KWD', '2020-07-15')).toEqual({ rate: '0.34721', ...july })
    expect(await rate('EUR', 'VEF', '2020-07-15')).toBeNull()
    later(61)
    expect(await source.pass()).toEqual([DAILY])
  })

  test('the money of Zimbabwe under its code, also in the months that were stored under its other name', async () => {
    // As version 1.0 stored them. Only one of them has the code too, which stays as it is.
    await store('ec-monthly', '2026-11-01', { CHF: '0.93', ZIG: '30.5' })
    await store('ec-monthly', '2026-10-01', { CHF: '0.93', ZIG: '31', ZWG: '32' })
    const december = JSON.stringify([
      { isoA3Code: 'CHF', value: 0.9157 },
      { isoA3Code: 'ZIG', value: 29.26653 },
    ])
    const source = sources({ ...usual(), [month(2026, 12)]: december })
    await source.pass()
    const monthly = { source: 'ec-monthly' }
    expect(await rate('EUR', 'ZWG', '2026-12-24')).toEqual({ rate: '29.26653', day: '2026-12-01', ...monthly })
    expect(await rate('EUR', 'ZWG', '2026-11-15')).toEqual({ rate: '30.5', day: '2026-11-01', ...monthly })
    expect(await rate('EUR', 'ZWG', '2026-10-15')).toMatchObject({ rate: '32' })
  })

  test('the month before too, while the current one is not published', async () => {
    vi.setSystemTime(new Date('2027-01-01T08:00:00Z'))
    const source = sources({ ...usual(), [month(2027, 1)]: { status: 500, text: files.notPublished } })
    expect(await source.pass()).toEqual([DAILY, RECENT, month(2027, 1), month(2026, 12)])
    expect(await rate('EUR', 'KWD', '2027-01-01')).toMatchObject({ rate: '0.33846', day: '2026-12-01' })
    source.answers[month(2027, 1)] = JSON.stringify([{ isoA3Code: 'KWD', value: 0.34 }])
    later(61)
    expect(await source.pass()).toEqual([DAILY, month(2027, 1)])
    expect(await rate('EUR', 'KWD', '2027-01-01')).toMatchObject({ rate: '0.34', day: '2027-01-01' })
  })

  test('nothing in a closed network', () => {
    const tasksWith = (env: object) => ({ ...server.deps, config: loadConfig({ ...valid, ...env }) })
    expect(fetchTasks(tasksWith({ RATES: 'off' }))).toEqual([])
    // At once: a new installation has none.
    const [rates] = businessTasks(tasksWith({})).filter(({ name }) => name === 'rates:fetch')
    expect(rates).toMatchObject({ everySeconds: 60, atOnce: true })
  })
})

describe('a source that fails', () => {
  test('with one odd line, leaves the older rates and stores nothing of its file', async () => {
    const source = sources(usual())
    await source.pass()
    later(61)
    source.answers[DAILY] = files.daily.replace('2026-12-24', '2026-12-25').replace("rate='24.493'", "rate='N/A'")
    await expect(source.pass()).rejects.toMatchObject({ code: 'ecb_RatesUnreadable' })
    expect((await storedDays('ecb')).at(-1)).toBe('2026-12-24')
    expect(await rate('EUR', 'CHF', '2026-12-25')).toMatchObject({ rate: '0.9249', day: '2026-12-24' })
  })

  test('with a day that has not come yet, is refused', async () => {
    const source = sources({ ...usual(), [DAILY]: files.daily.replace('2026-12-24', '2027-12-24') })
    await expect(source.pass()).rejects.toMatchObject({ code: 'ecb_RatesUnreadable' })
    expect(await storedDays('ecb')).toEqual([])
  })

  test('leaves no rate, which is an answer and not an error', async () => {
    await expect(sources({}).pass()).rejects.toMatchObject({ code: 'ecb_Error' })
    expect(await rate('EUR', 'CHF', '2026-12-24')).toBeNull()
  })

  test('does not hold up the other one, and is tried again after five minutes', async () => {
    const source = sources({ [month(2026, 12)]: files.december })
    await expect(source.pass()).rejects.toMatchObject({ code: 'ecb_Error' })
    expect(await rate('EUR', 'CHF', '2026-12-24')).toMatchObject({ rate: '0.9157', source: 'ec-monthly' })
    Object.assign(source.answers, usual())
    later(1)
    expect(await source.pass()).toEqual([])
    later(5)
    expect(await source.pass()).toEqual([DAILY, RECENT])
    expect(await rate('EUR', 'CHF', '2026-12-24')).toMatchObject({ rate: '0.9249', source: 'ecb' })
  })

  test('keeps an old day in mind until it answers', async () => {
    const source = sources(usual())
    await source.pass()
    expect(await rate('EUR', 'KWD', '2026-10-05')).toBeNull()
    await expect(source.pass()).rejects.toMatchObject({ code: expect.stringMatching(/^ecb_|^ec_monthly_/) })
    source.answers[HISTORY] = ecbFile({ '2026-12-24': '0.9249', '1999-01-04': '1.6168' })
    source.answers[month(2026, 10)] = JSON.stringify([{ isoA3Code: 'KWD', value: 0.35 }])
    later(1)
    expect(await source.pass()).toEqual([])
    later(5)
    expect(await source.pass()).toEqual([HISTORY, month(2026, 10)])
    expect(await rate('EUR', 'KWD', '2026-10-05')).toMatchObject({ rate: '0.35', day: '2026-10-01' })
  })

  test('with an error page, is not read as a month without rates', async () => {
    const source = sources({ ...usual(), [month(2026, 12)]: { status: 500, text: '<html>Oops</html>' } })
    await expect(source.pass()).rejects.toMatchObject({ code: 'ec_monthly_HTTP_500' })
  })
})

describe('a download', () => {
  async function serve(listener: RequestListener): Promise<string> {
    const http = createServer(listener)
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    onTestFinished(() => {
      http.closeAllConnections()
      http.close()
    })
    return `http://127.0.0.1:${(http.address() as AddressInfo).port}/file?year=2026`
  }

  test('tells the source nothing but the address of the file', async () => {
    let sent: IncomingHttpHeaders = {}
    const url = await serve((request, response) => {
      sent = request.headers
      response.end('é')
    })
    expect(await download(url)).toEqual({ status: 200, text: 'é' })
    expect(Object.keys(sent).sort()).toEqual(['connection', 'host'])
  })

  test('of 30 MB is given up', async () => {
    let written = 0
    const url = await serve((_request, response) => {
      const chunk = Buffer.alloc(1024 * 1024, ' ')
      const write = () => {
        while (written < 30 && !response.destroyed) {
          written++
          if (!response.write(chunk)) return void response.once('drain', write)
        }
        response.end()
      }
      write()
    })
    await expect(download(url)).rejects.toMatchObject({ code: 'ANSWER_TOO_LONG' })
  })

  test.each<[string, RequestListener]>([
    ['never starts', () => {}],
    ['never ends', (_request, response) => void response.write('<')],
  ])('that %s is given up', async (_what, listener) => {
    const url = await serve(listener)
    await expect(download(url, { timeoutMs: 200 })).rejects.toThrow()
  })

  test('that is not text is refused', async () => {
    const url = await serve((_request, response) => void response.end(Buffer.from([0x3c, 0xff])))
    await expect(download(url)).rejects.toThrow(TypeError)
  })

  test('follows no redirect', async () => {
    const url = await serve((_request, response) => void response.writeHead(302, { location: '/other' }).end())
    expect(await download(url)).toMatchObject({ status: 302 })
  })
})

describe('GET /api/exchange-rates', () => {
  const ask = async (query: string) => {
    const cookie = people.cookieOf('full')
    const answer = await server.call('GET', `/api/exchange-rates?${query}`, { cookie, company: people.companies.B })
    return [answer.statusCode, answer.json()]
  }

  beforeEach(() => sources(usual()).pass())

  test('answers what one unit is worth in the currency of the company', async () => {
    expect(await ask('currency=EUR&day=2026-12-24')).toEqual([
      200,
      { rate: '0.9249', day: '2026-12-24', source: 'ecb' },
    ])
    expect(await ask('currency=CHF&day=2026-12-24')).toEqual([200, { rate: '1', day: '2026-12-24', source: 'same' }])
  })

  test('answers RATE_UNKNOWN without an official rate, and for an old day until it is fetched', async () => {
    const unknown = [404, { code: 'RATE_UNKNOWN' }]
    expect(await ask('currency=KPW&day=2026-12-24')).toEqual(unknown)
    expect(await ask('currency=ZZZ&day=2026-12-24')).toEqual(unknown)
    expect(await ask('currency=EUR&day=0000-01-01')).toEqual(unknown)
    expect(await ask('currency=EUR&day=9999-12-31')).toEqual(unknown)
    expect(await ask('currency=EUR&day=2020-03-05')).toEqual(unknown)
    expect([...wantedDays]).toEqual(['2020-03-05'])
  })

  test.each([
    '',
    'currency=EUR',
    'currency=eur&day=2026-12-24',
    'currency=EUR&day=2026-02-30',
    'currency=EUR&day=today',
  ])('refuses the query "%s"', async (query) => expect(await ask(query)).toEqual([400, { code: 'INVALID_REQUEST' }]))
})
