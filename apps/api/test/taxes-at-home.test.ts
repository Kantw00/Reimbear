import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { category, expense, expenseLine, reportSubmission } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { seedManager } from './support/expenses.ts'
import { seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { photo, sendReceipt } from './support/receipts.ts'
import { reportOf } from './support/review.ts'
import { startTestServer } from './support/server.ts'

// The taxes of a purchase at home, where we have no rules: as the receipt prints them, or by the rates that the company
// entered.

const NEW_YORK = { country: 'US', currency: 'USD', timeZone: 'America/New_York' }
const MONTREAL = { country: 'CA', currency: 'CAD', timeZone: 'America/Toronto' }
const TOKYO = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo' }
const ZURICH = { country: 'CH', currency: 'CHF', timeZone: 'Europe/Zurich' }

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, { env: { SIGNUPS: 'open' } })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

let clients = 0
/** Each request comes from another address, so that the limits of the routes stay out of the way. */
const address = () => {
  clients += 1
  return `10.4.${clients >> 8}.${clients & 255}`
}

/** A company with Ada, who administers it, Olga, who has expenses, Marc, who approves, and Alan, who does the books. */
async function companyIn(place: { country: string; currency: string; timeZone: string }) {
  const someone = async (name: string) => {
    const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name, secondFactor: true })
    return { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
  }
  const founder = await someone('Ada')
  const body = { name: 'Acme', locale: 'en', ...place }
  const made = await server.call('POST', '/api/companies', { cookie: founder.cookie, body, ip: address() })
  expect(made.statusCode).toBe(201)
  const id: string = made.json().id
  const actor = (person: { id: string; cookie: string }) => {
    const send = async (method: string, url: string, body?: object) => {
      const { cookie } = person
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body, ip: address() })
      const isJson = String(answer.headers['content-type']).includes('json')
      return { status: answer.statusCode, body: isJson ? answer.json() : answer.body }
    }
    /** The answer to a request that is taken. */
    const must = async (method: string, url: string, body?: object) => {
      const answer = await send(method, url, body)
      if (answer.status >= 300) throw new Error(`Refused: ${method} ${url} ${JSON.stringify(answer)}`)
      return answer.body
    }
    return { ...person, company: id, send, must }
  }
  const join = async (name: string, roles: Role[]) => {
    const person = await someone(name)
    await seedMember(superDb, id, person.id, roles)
    return actor(person)
  }
  const [olga, marc, alan] = [
    await join('Olga', ['employee']),
    await join('Marc', ['manager']),
    await join('Alan', ['accountant']),
  ]
  await seedManager(superDb, id, olga.id, marc.id)
  return { ...place, id, ada: actor(founder), olga, marc, alan }
}
type Company = Awaited<ReturnType<typeof companyIn>>

const today = ({ timeZone }: Company) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
const versionOf = async (reportId: string) => ({ version: (await reportOf(superDb, reportId)).version })

/** Writes down a meal of Olga, with its receipt. */
async function meal(company: Company, input: object) {
  const { olga, country, currency } = company
  const { categories } = await olga.must('GET', '/categories')
  const receipt = await sendReceipt(server.call, olga, await photo())
  const id = randomUUID()
  // Each in a place of its own: two that are alike are a probable duplicate.
  const spent = {
    spentOn: today(company),
    merchant: `Diner ${id.slice(0, 8)}`,
    country,
    currency,
    categoryId: categories[0].id,
  }
  await olga.must('POST', '/expenses', { id, ...spent, receiptId: receipt.id, ...input })
  return olga.must('GET', `/expenses/${id}`)
}

async function reportWith({ olga }: Company, expenseId: string): Promise<string> {
  const id = randomUUID()
  await olga.must('POST', '/reports', { id, title: 'Visit', expenseIds: [expenseId] })
  return id
}
const sendIt = async ({ olga }: Company, id: string) =>
  olga.send('POST', `/reports/${id}/submit`, { ...(await versionOf(id)), explanations: [] })

/** Sends the expense and approves it. */
async function approved(company: Company, expenseId: string): Promise<string> {
  const id = await reportWith(company, expenseId)
  expect(await sendIt(company, id)).toMatchObject({ status: 200 })
  await company.marc.must('POST', `/approvals/${id}/approve`, await versionOf(id))
  return id
}

/** Gives the first category its cost account, and says what comes of its review. */
async function review({ alan }: Company, id: string) {
  const { categories } = await alan.must('GET', '/categories')
  await alan.must('PATCH', `/categories/${categories[0].id}`, { account: '6000', accountName: 'Meals' })
  const { results } = await alan.must('POST', '/review/complete', { reports: [{ id, ...(await versionOf(id)) }] })
  return results[0]
}

const inReview = async ({ alan }: Company, state = 'approved') =>
  (await alan.must('GET', `/review?state=${state}`)).expenses

/** The cells of the file of an export: the account, the rate, the debit and the credit of each line. */
async function exported({ alan }: Company, reportId: string): Promise<(string | undefined)[][]> {
  const books = { employeesAccount: '2000', employeesAccountName: 'Staff', journal: 'EXP', journalName: 'Expenses' }
  await alan.must('PATCH', '/accounting-settings', books)
  const id = randomUUID()
  await alan.must('POST', '/exports', { id, reportIds: [reportId] })
  const file: string = await alan.must('GET', `/exports/${id}/file?format=csv`)
  const [header = '', ...rows] = file
    .replace(/^\ufeff/, '')
    .trim()
    .split('\r\n')
  const separator = header.includes(';') ? ';' : ','
  const names = header.split(separator)
  return rows.map((row) =>
    ['Account', 'VAT rate', 'Debit', 'Credit'].map((name) => row.split(separator)[names.indexOf(name)]),
  )
}

const byRate = async (company: Company, ...rates: number[]) => {
  await company.alan.must('PATCH', '/accounting-settings', { taxMode: 'rates' })
  for (const rate of rates) {
    const own = { id: randomUUID(), rate, label: 'Consumption tax', from: today(company) }
    await company.alan.must('POST', '/vat-rates', own)
  }
}

const SALES_TAX = [{ label: 'Sales Tax', rate: null, amount: 382 }]

describe('as printed', () => {
  // New York City, 8 7/8%: https://www.tax.ny.gov/pdf/publications/sales/pub718.pdf
  // 8.875% of USD 43.08 is 3.82, and 46.90 was paid.
  test('a receipt of New York is cost as a whole, without a doubt and without an account for its tax', async () => {
    const company = await companyIn(NEW_YORK)
    const spent = await meal(company, { amount: 4690, taxes: SALES_TAX })
    expect(spent).toMatchObject({ findings: [], missing: [], taxes: SALES_TAX })
    expect(spent.lines).toEqual([{ vatRate: 0, gross: 4690, vat: 0 }])
    const id = await approved(company, spent.id)
    expect(await inReview(company)).toMatchObject([{ findings: [], doubts: [], taxes: SALES_TAX }])

    // Whatever the share says.
    const { categories } = await company.alan.must('GET', '/categories')
    await company.alan.must('PATCH', `/categories/${categories[0].id}`, { vatRecoveryPercent: 100 })
    expect(await review(company, id)).toMatchObject({ code: null, lines: [] })
    const [{ lines }] = await inReview(company, 'reviewed')
    expect(lines).toMatchObject([
      { booked: { gross: 4690, vat: 0, recoverable: 0, account: '6000', vatAccount: null } },
    ])
    expect(await exported(company, id)).toEqual([
      ['6000', '', '46.90', ''],
      ['2000', '', '', '46.90'],
    ])
  })

  // https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate/calculator.html
  // CAD 100.00 with GST at 5% and QST at 9.975%: 5.00 and 9.98.
  test('a receipt of Quebec keeps both taxes by name and amount, and the list of taxes paid adds them up', async () => {
    const company = await companyIn(MONTREAL)
    const taxes = [
      { label: 'TPS/GST', rate: 500, amount: 500 },
      { label: 'TVQ/QST', rate: null, amount: 998 },
    ]
    const spent = await meal(company, { amount: 11_498, taxes })
    expect(spent).toMatchObject({ taxes, findings: [] })
    await review(company, await approved(company, spent.id))
    const list = await company.alan.must('GET', '/review/foreign-taxes')
    const inCanada = { country: 'CA', currency: 'CAD', expenses: 1, inUnion: false }
    expect(list.taxes).toMatchObject(taxes.map((tax) => ({ ...inCanada, ...tax })))
  })

  test('a purchase abroad has no rate in the files either, and lines are refused everywhere', async () => {
    const company = await companyIn(NEW_YORK)
    const taxes = [{ label: 'MWST', rate: 810, amount: 75 }]
    const spent = await meal(company, { country: 'CH', amount: 1000, taxes })
    const id = await approved(company, spent.id)
    await review(company, id)
    expect((await exported(company, id)).map(([, rate]) => rate)).toEqual(['', ''])
    for (const country of ['US', 'CH']) {
      const lines = [{ vatRate: 0, gross: 1000 }]
      const input = { id: randomUUID(), country, currency: 'USD', amount: 1000, lines }
      expect(await company.olga.send('POST', '/expenses', input)).toEqual({
        ...{ status: 422, body: { code: 'TAXES_IN_WRONG_PLACE' } },
      })
    }
  })

  test('in a country with rules, a purchase abroad keeps the 0% that its file always had', async () => {
    const company = await companyIn(ZURICH)
    const spent = await meal(company, {
      country: 'US',
      amount: 1000,
      taxes: [{ label: 'Tax', rate: null, amount: 80 }],
    })
    const id = await approved(company, spent.id)
    await review(company, id)
    expect((await exported(company, id)).map(([, rate]) => rate)).toEqual(['0.00', ''])
  })
})

describe('by the rates of the company', () => {
  // 8% for food to take away and 10% for the rest: https://www.nta.go.jp/english/taxes/consumption_tax/01.htm
  // JPY 1,080 holds 80 and JPY 1,100 holds 100.
  const lines = [
    { vatRate: 800, gross: 1080, vat: 80 },
    { vatRate: 1000, gross: 1100, vat: 100 },
  ]

  test('a receipt of Japan books both, and recovers what accounting has set', async () => {
    const company = await companyIn(TOKYO)
    await byRate(company, 800, 1000)
    const spent = await meal(company, { amount: 2180, lines })
    expect(spent).toMatchObject({ findings: [], missing: [], lines })
    const id = await approved(company, spent.id)
    // Nothing is claimed back until somebody says so.
    expect((await inReview(company))[0].lines.map((line: { booked: object }) => line.booked)).toMatchObject([
      { vat: 80, recoverable: 0 },
      { vat: 100, recoverable: 0 },
    ])
    const { categories } = await company.alan.must('GET', '/categories')
    const share = { vatRecoveryPercent: 100, vatAccount: '1560', vatAccountName: 'Consumption tax' }
    await company.alan.must('PATCH', `/categories/${categories[0].id}`, share)
    expect(await review(company, id)).toMatchObject({ code: null })
    expect(await exported(company, id)).toEqual([
      ['6000', '8.00', '1000', ''],
      ['1560', '8.00', '80', ''],
      ['6000', '10.00', '1000', ''],
      ['1560', '10.00', '100', ''],
      ['2000', '', '', '2180'],
    ])
  })

  test('a rate is unknown only for a day without any, and unusual when the company has others', async () => {
    const company = await companyIn(TOKYO)
    const kinds = async (input: object) =>
      (await meal(company, { amount: 1080, ...input })).findings.map(({ kind }: { kind: string }) => kind)
    await byRate(company)
    expect(await kinds({ lines: [lines[0]] })).toEqual(['rates-unknown'])
    await byRate(company, 800)
    expect(await kinds({ lines: [lines[0]] })).toEqual([])
    expect(await kinds({ lines: [{ vatRate: 0, gross: 1080 }] })).toEqual([])
    expect(await kinds({ lines: [{ vatRate: 1000, gross: 1080 }] })).toEqual(['unusual-rate'])
    expect(await kinds({ lines: [{ vatRate: 800, gross: 1080, vat: 800 }] })).toEqual(['vat-differs'])
    expect(await kinds({ spentOn: '2026-12-01', lines: [lines[0]] })).toContain('rates-unknown')
  })
})

describe('from one way to the other', () => {
  const change = (person: Company['alan'], taxMode: string) => person.send('PATCH', '/accounting-settings', { taxMode })

  test('is for an administrator or an accountant, and is in the history with both values', async () => {
    const company = await companyIn(NEW_YORK)
    const { ada, olga, marc, alan } = company
    for (const person of [olga, marc]) {
      expect(await change(person, 'rates')).toEqual({ status: 403, body: { code: 'FORBIDDEN' } })
    }
    expect(await change(ada, 'rates')).toMatchObject({ status: 200, body: { taxMode: 'rates' } })
    expect(await change(alan, 'rates')).toMatchObject({ status: 200, body: { taxMode: 'rates' } })
    expect(await change(alan, 'printed')).toMatchObject({ status: 200, body: { taxMode: 'printed' } })
    const { changes } = await ada.must('GET', '/setting-changes?area=accounts')
    // The second request changed nothing.
    expect(changes).toMatchObject([
      { actor: { userId: alan.id }, before: { taxMode: 'rates' }, after: { taxMode: 'printed' } },
      { actor: { userId: ada.id }, before: { taxMode: 'printed' }, after: { taxMode: 'rates' } },
    ])
  })

  test('reaches no other company', async () => {
    const [one, other] = [await companyIn(NEW_YORK), await companyIn(MONTREAL)]
    await one.ada.must('PATCH', '/accounting-settings', { taxMode: 'rates' })
    expect(await other.olga.must('GET', '/companies/current')).toMatchObject({ taxMode: 'printed' })
  })

  test('leaves what was sent as it was, and asks for the rates of what was not', async () => {
    const company = await companyIn(TOKYO)
    const { olga, alan } = company
    const taxes = [{ label: '消費税', rate: 1000, amount: 100 }]
    const sent = await meal(company, { amount: 1100, taxes })
    const draft = await meal(company, { amount: 1100, taxes })
    const waiting = await reportWith(company, draft.id)
    const id = await approved(company, sent.id)
    const kept = () => superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, id))
    const before = { seen: await olga.must('GET', `/reports/${id}`), kept: await kept() }
    await byRate(company, 1000)

    expect(await olga.must('GET', `/reports/${id}`)).toEqual(before.seen)
    expect(await kept()).toEqual(before.kept)
    // Its tax is in the list of taxes paid. In a line, it would be claimed a second time.
    const asLine = { ...{ version: sent.version, lines: [{ vatRate: 1000, gross: 1100 }] } }
    const [row] = await inReview(company)
    expect(await alan.send('PATCH', `/review/expenses/${sent.id}`, { ...asLine, version: row.version })).toEqual({
      ...{ status: 422, body: { code: 'TAXES_IN_WRONG_PLACE' } },
    })
    expect(await review(company, id)).toMatchObject({ code: null })
    expect((await exported(company, id)).map(([account, rate]) => [account, rate])).toEqual([
      ['6000', ''],
      ['2000', ''],
    ])

    const missing = { id: draft.id, missing: ['lines'] }
    const incomplete = { status: 422, body: { code: 'EXPENSES_INCOMPLETE', expenses: [missing] } }
    expect(await sendIt(company, waiting)).toMatchObject(incomplete)
    expect(await olga.must('GET', `/expenses/${draft.id}`)).toMatchObject({ taxes, missing: ['lines'], findings: [] })
    const lines = [{ vatRate: 1000, gross: 1100 }]
    const { version } = await olga.must('GET', `/expenses/${draft.id}`)
    expect(await olga.must('PATCH', `/expenses/${draft.id}`, { version, lines })).toMatchObject({
      ...{ taxes: [], missing: [], lines: [{ vatRate: 1000, gross: 1100, vat: 100 }] },
      dropped: { lines: [], taxes },
    })
    expect(await sendIt(company, waiting)).toMatchObject({ status: 200 })
  })

  const lineAt = (vatRate: number) => ({ lines: [{ vatRate, gross: 1100 }] })
  const incomplete = (id: string) => ({
    ...{ status: 422, body: { code: 'EXPENSES_INCOMPLETE', expenses: [{ id, missing: ['lines'] }] } },
  })
  const seen = ({ olga }: Company, id: string) => olga.must('GET', `/expenses/${id}`)

  test('asks for the rate also where no tax was typed, which may only mean that nobody looked', async () => {
    const company = await companyIn(TOKYO)
    const { olga } = company
    const draft = await meal(company, { amount: 1100 })
    const nowhere = await meal(company, { country: null, amount: 1100 })
    const abroad = await meal(company, { country: 'CH', amount: 1100 })
    const id = await reportWith(company, draft.id)
    expect(draft).toMatchObject({ missing: [], lines: [{ vatRate: 0 }] })
    await byRate(company, 1000)

    expect(await seen(company, draft.id)).toMatchObject({ missing: ['lines'], lines: [] })
    expect(await sendIt(company, id)).toMatchObject(incomplete(draft.id))
    const found = await olga.must('PATCH', `/expenses/${nowhere.id}`, { version: nowhere.version, country: 'JP' })
    expect(found).toMatchObject({ missing: ['lines'], lines: [] })
    expect(await seen(company, abroad.id)).toMatchObject({ missing: [], lines: [{ vatRate: 0 }] })
    // "No tax" is an answer, once a person gives it.
    const { version } = await seen(company, draft.id)
    await olga.must('PATCH', `/expenses/${draft.id}`, { version, ...lineAt(0) })
    expect(await sendIt(company, id)).toMatchObject({ status: 200 })
  })

  test('asks for the rate of what comes back later, but not where accounting has entered one', async () => {
    const company = await companyIn(TOKYO)
    const { olga, alan } = company
    const [back, corrected] = [await meal(company, { amount: 1100 }), await meal(company, { amount: 1100 })]
    const [id, other] = [await approved(company, back.id), await approved(company, corrected.id)]
    await byRate(company, 1000)
    // Of what is sent, nothing is asked: its owner could not answer.
    expect(await seen(company, back.id)).toMatchObject({ missing: [], lines: [{ vatRate: 0 }] })
    const row = (await inReview(company)).find((each: { id: string }) => each.id === corrected.id)
    await alan.must('PATCH', `/review/expenses/${corrected.id}`, { version: row.version, ...lineAt(1000) })
    for (const each of [id, other]) {
      await alan.must('POST', `/review/${each}/return`, { ...(await versionOf(each)), reason: 'Which rate?' })
    }

    expect(await seen(company, back.id)).toMatchObject({ missing: ['lines'], lines: [] })
    expect(await sendIt(company, id)).toMatchObject(incomplete(back.id))
    const { version } = await seen(company, back.id)
    await olga.must('PATCH', `/expenses/${back.id}`, { version, ...lineAt(0) })
    expect(await sendIt(company, id)).toMatchObject({ status: 200 })
    // This round was written by rate, so its answer stays when it comes back once more.
    await olga.must('POST', `/reports/${id}/withdraw`, await versionOf(id))
    expect(await seen(company, back.id)).toMatchObject({ missing: [], lines: [{ vatRate: 0 }] })
    expect(await seen(company, corrected.id)).toMatchObject({ missing: [], lines: [{ vatRate: 1000, vat: 100 }] })
  })

  test('the files give no rate for what was sent before, nor for its reversal, and 0% for what has none', async () => {
    const company = await companyIn(TOKYO)
    const { alan } = company
    const before = await approved(company, (await meal(company, { amount: 1100 })).id)
    await review(company, before)
    await byRate(company, 1000)
    const reversal = randomUUID()
    await alan.must('POST', `/review/${before}/reverse`, { id: reversal, reason: 'Paid twice' })
    const rates = async (id: string) => (await exported(company, id)).map(([account, rate]) => [account, rate])
    for (const id of [before, reversal]) {
      expect(await rates(id)).toEqual([
        ['6000', ''],
        ['2000', ''],
      ])
    }
    const after = await approved(company, (await meal(company, { amount: 1100, ...lineAt(0) })).id)
    await review(company, after)
    // Of this one it is known, also once the company has gone back.
    expect(await change(alan, 'printed')).toMatchObject({ status: 200 })
    expect(await rates(after)).toEqual([
      ['6000', '0.00'],
      ['2000', ''],
    ])
  })

  test('a rate that accounting enters for what was sent before is in the files', async () => {
    const company = await companyIn(TOKYO)
    const spent = await meal(company, { amount: 1100 })
    const id = await approved(company, spent.id)
    await byRate(company, 1000)
    const [row] = await inReview(company)
    await company.alan.must('PATCH', `/review/expenses/${spent.id}`, { version: row.version, ...lineAt(1000) })
    await review(company, id)
    expect((await exported(company, id)).map(([, rate]) => rate)).toEqual(['10.00', ''])
  })

  test('the review says what was sent as printed, also in a reversal, and of nothing else', async () => {
    const company = await companyIn(TOKYO)
    const { alan } = company
    const before = await approved(company, (await meal(company, { amount: 1100 })).id)
    await byRate(company, 1000)
    const [waiting] = await inReview(company)
    expect(waiting).toMatchObject({ report: { id: before, sentAsPrinted: true }, lines: [{ vatRate: 0 }] })
    // The answer to a correction replaces the row of the table.
    const note = { version: waiting.version, ...lineAt(1000) }
    const corrected = await alan.must('PATCH', `/review/expenses/${waiting.id}`, note)
    expect(corrected).toMatchObject({ report: { sentAsPrinted: true }, lines: [{ vatRate: 1000 }] })
    await review(company, before)
    const reversal = randomUUID()
    await alan.must('POST', `/review/${before}/reverse`, { id: reversal, reason: 'Paid twice' })
    const after = await approved(company, (await meal(company, { amount: 1100, ...lineAt(0) })).id)

    const reports = [...(await inReview(company, 'reviewed')), ...(await inReview(company))].map(({ report }) => report)
    const said = Object.fromEntries(reports.map(({ id, sentAsPrinted }) => [id, sentAsPrinted]))
    expect(said).toEqual({ [before]: true, [reversal]: true, [after]: undefined })
  })

  test('a draft that is changed otherwise loses the taxes as printed, and says so', async () => {
    const company = await companyIn(TOKYO)
    const taxes = [{ label: 'Tax', rate: 1000, amount: 100 }]
    const draft = await meal(company, { amount: 1100, taxes })
    await byRate(company, 1000)
    const body = { version: draft.version, note: 'With a client' }
    expect(await company.olga.must('PATCH', `/expenses/${draft.id}`, body)).toMatchObject({
      ...{ taxes: [], lines: [], missing: ['lines'] },
      dropped: { lines: [], taxes },
    })
  })

  test('goes back only while no expense has a rate', async () => {
    const company = await companyIn(TOKYO)
    await byRate(company, 1000)
    await meal(company, { amount: 1100, lines: [{ vatRate: 0, gross: 1100 }] })
    expect(await change(company.alan, 'printed')).toMatchObject({ status: 200 })
    await byRate(company)
    const { id } = await meal(company, { amount: 1100, lines: [{ vatRate: 1000, gross: 1100 }] })
    expect(await change(company.alan, 'printed')).toEqual({ status: 409, body: { code: 'RATES_IN_USE' } })
    expect(await company.olga.must('GET', '/companies/current')).toMatchObject({ taxMode: 'rates' })
    // Of one that is gone, nobody knows any more.
    expect((await company.olga.send('DELETE', `/expenses/${id}`)).status).toBe(204)
    expect(await change(company.alan, 'printed')).toMatchObject({ status: 200 })
  })

  test('a rate that is being saved keeps the company from going back at the same moment', async () => {
    const company = await companyIn(TOKYO)
    await byRate(company, 1000)
    const { id, version } = await meal(company, { amount: 1100, ...lineAt(0) })
    const { categories } = await company.olga.must('GET', '/categories')
    const [saving, changing] = await superDb.transaction(async (tx) => {
      // The saving has read the settings by the time it asks for the new category.
      const isNext = and(eq(category.companyId, company.id), eq(category.id, categories[1].id))
      await tx.select().from(category).where(isNext).for('update')
      const body = { version, categoryId: categories[1].id, ...lineAt(1000) }
      const saving = company.olga.send('PATCH', `/expenses/${id}`, body)
      await untilWaiting(superDb, 1)
      const changing = change(company.alan, 'printed')
      await untilWaiting(superDb, 2)
      return [saving, changing]
    })
    expect(await saving).toMatchObject({ status: 200 })
    expect(await changing).toEqual({ status: 409, body: { code: 'RATES_IN_USE' } })
  })

  test('a sending and the change to rates do not stop each other', async () => {
    const company = await companyIn(TOKYO)
    const { id: expenseId } = await meal(company, { amount: 1100 })
    const id = await reportWith(company, expenseId)
    const [sending, changing] = await superDb.transaction(async (tx) => {
      await tx.select().from(expense).where(eq(expense.id, expenseId)).for('update')
      // It has its report by then, and not yet the settings.
      const sending = sendIt(company, id)
      await untilWaiting(superDb, 1)
      const changing = change(company.alan, 'rates')
      await untilWaiting(superDb, 2)
      return [sending, changing]
    })
    expect(await sending).toMatchObject({ status: 200 })
    expect(await changing).toMatchObject({ status: 200 })
    expect(await seen(company, expenseId)).toMatchObject({ missing: [], lines: [{ vatRate: 0 }] })
  })

  test('what is sent at the same moment follows the way that is chosen', async () => {
    const company = await companyIn(TOKYO)
    const draft = await meal(company, { amount: 1100, taxes: [{ label: 'Tax', rate: 1000, amount: 100 }] })
    const id = await reportWith(company, draft.id)
    const sending = await superDb.transaction(async (tx) => {
      await tx.execute(sql`select 1 from app.accounting_settings where company_id = ${company.id} for no key update`)
      const answer = sendIt(company, id)
      await untilWaiting(superDb, 1)
      await tx.update(companySettings).set({ taxMode: 'rates' }).where(eq(companySettings.companyId, company.id))
      return [answer]
    })
    expect(await sending[0]).toMatchObject({ status: 422, body: { code: 'EXPENSES_INCOMPLETE' } })
    const stored = and(eq(expenseLine.companyId, company.id), eq(expenseLine.expenseId, draft.id))
    expect(await superDb.select().from(expenseLine).where(stored)).toMatchObject([{ vatRate: 0 }])
  })
})
