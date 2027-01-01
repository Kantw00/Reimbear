import { randomUUID } from 'node:crypto'
import { type AnyCountry, isCountry, type Role, type TimeZone } from '@reimbear/core'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'
import openapi from '../../../packages/api-types/openapi.json' with { type: 'json' }
import { accountingExport, reading, readingSettings, readingUse } from '../src/db/accounting-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { accountingSettings, category, expenseLine, mileageTrip, receipt, report } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import { tokensThisMonth } from '../src/reading/budget.ts'
import { afterPrepared } from '../src/reading/start.ts'
import { companyOf } from '../src/settings/starter.ts'
import { seedManager } from './support/expenses.ts'
import { seedMember, seedPerson, seedSession } from './support/identity.ts'
import { lockLog, untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase, tablesWithoutForcedRls } from './support/postgres.ts'
import { photo, seedReceipt, sendReceipt } from './support/receipts.ts'
import { reportOf } from './support/review.ts'
import { startTestServer } from './support/server.ts'

// Companies in countries that Reimbear has no rules for. What they need is entered, and nothing is guessed.

type Place = { country: AnyCountry; currency: string; timeZone: TimeZone }

const LOS_ANGELES: Place = { country: 'US', currency: 'USD', timeZone: 'America/Los_Angeles' }
const TOKYO: Place = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo' }
const NAIROBI: Place = { country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi' }
const PLACES = [
  ['the United States', LOS_ANGELES],
  ['Japan', TOKYO],
  ['Kenya', NAIROBI],
] as const

let database: TestDatabase
let superDb: Db
/** The role that owns the tables, which is the one that `app.erase` acts as. */
let ownerDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  ownerDb = createDb(database.ownerUrl)
  server = await startTestServer(database, { env: { SIGNUPS: 'open' } })
})

afterAll(async () => {
  await server?.stop()
  await ownerDb?.$client.end()
  await superDb?.$client.end()
  await database?.drop()
})

let clients = 0
/** Each request comes from another address, so that the limits of the routes stay out of the way. */
const address = () => {
  clients += 1
  return `10.3.${clients >> 8}.${clients & 255}`
}

async function someone(name: string) {
  const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name, secondFactor: true })
  return { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

const create = async (cookie: string, body: object) => {
  const answer = await server.call('POST', '/api/companies', { cookie, body, ip: address() })
  return { status: answer.statusCode, body: answer.json() }
}

/** A company made as people make one, by Ada, who administers it. Olga has expenses, Marc approves, Alan does the books. */
async function companyIn(place: object) {
  const ada = await someone('Ada')
  const made = await create(ada.cookie, { name: 'Acme', locale: 'en', ...place })
  expect(made.status).toBe(201)
  const id: string = made.body.id
  const actor = (person: { id: string; cookie: string }) => ({
    ...person,
    company: id,
    send: async (method: string, url: string, body?: object) => {
      const { cookie } = person
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body, ip: address() })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    },
  })
  const join = async (name: string, roles: Role[]) => {
    const person = await someone(name)
    await seedMember(superDb, id, person.id, roles)
    return actor(person)
  }
  const olga = await join('Olga', ['employee'])
  const marc = await join('Marc', ['manager'])
  const alan = await join('Alan', ['accountant'])
  await seedManager(superDb, id, olga.id, marc.id)
  const inside = <T>(work: (tx: Tx) => Promise<T>) => withCompany(server.deps.db, id, work)
  return { id, ada: actor(ada), olga, marc, alan, inside }
}
type Company = Awaited<ReturnType<typeof companyIn>>

const must = async (sent: Promise<{ status: number; body: ReturnType<typeof JSON.parse> }>) => {
  const { status, body } = await sent
  if (status >= 300) throw new Error(`A request was refused: ${status} ${JSON.stringify(body)}`)
  return body
}

/** The day it is in a zone, moved by some days. */
const dayIn = (timeZone: string, days = 0) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

const lunch = (place: Place, input: object = {}) => ({
  id: randomUUID(),
  ...{ spentOn: dayIn(place.timeZone), merchant: 'Lunch', country: place.country, currency: place.currency },
  // Where we have no rules, a company starts with its taxes as printed.
  ...{ amount: 4650, ...(isCountry(place.country) ? { lines: [{ vatRate: 0, gross: 4650 }] } : { taxes: [] }) },
  ...input,
})

/** Sends a photo as a receipt of Olga, and returns its id. */
async function receiptOf({ olga }: Company): Promise<string> {
  const { id, answer } = await sendReceipt(server.call, olga, await photo())
  expect(answer.statusCode).toBe(201)
  return id
}

const versionOf = async (reportId: string) => ({ version: (await reportOf(superDb, reportId)).version })

/** Sends expenses of Olga in a report, as meals, and returns its id. */
async function submitted({ olga }: Company, ...expenses: { id: string }[]): Promise<string> {
  const { categories } = await must(olga.send('GET', '/categories'))
  const categoryId = categories[0].id
  for (const expense of expenses) await must(olga.send('POST', '/expenses', { categoryId, ...expense }))
  const id = randomUUID()
  await must(olga.send('POST', '/reports', { id, title: 'Visit', expenseIds: expenses.map((each) => each.id) }))
  await must(olga.send('POST', `/reports/${id}/submit`, { ...(await versionOf(id)), explanations: [] }))
  return id
}

/** Sends an expense of Olga as a meal, approves it, and returns what Alan needs to review its report. */
async function approved(company: Company, expense: { id: string }) {
  const { alan, marc } = company
  const { categories } = await must(alan.send('GET', '/categories'))
  const accounts = { account: '625700', accountName: 'Meals', vatAccount: '445660', vatAccountName: 'Tax' }
  await must(alan.send('PATCH', `/categories/${categories[0].id}`, accounts))
  const reportId = await submitted(company, expense)
  await must(marc.send('POST', `/approvals/${reportId}/approve`, await versionOf(reportId)))
  return { reportId, review: { reports: [{ id: reportId, ...(await versionOf(reportId)) }] } }
}

/** The same, reviewed. */
async function reviewed(company: Company, expense: { id: string }): Promise<string> {
  const { reportId, review } = await approved(company, expense)
  const { results } = await must(company.alan.send('POST', '/review/complete', review))
  expect(results).toMatchObject([{ code: null }])
  return reportId
}

/** Makes all that was sent or reviewed so many years older. */
const age = (companyId: string, years: number) =>
  superDb.transaction(async (tx) => {
    // These times are fixed by triggers.
    await tx.execute(sql`set local session_replication_role = 'replica'`)
    const columns = {
      report: ['submitted_at', 'approved_at', 'reviewed_at'],
      report_submission: ['at'],
      report_step: ['at'],
      expense: ['locked_at', 'updated_at'],
      receipt: ['locked_at', 'retain_until'],
    }
    for (const [table, times] of Object.entries(columns)) {
      const changes = times.map((time) => `${time} = ${time} - interval '${years} years'`).join(', ')
      await tx.execute(sql`update app.${sql.identifier(table)} set ${sql.raw(changes)} where company_id = ${companyId}`)
    }
  })

const lastDayOf = async (receiptId: string) =>
  (await superDb.select({ day: receipt.retainUntil }).from(receipt).where(eq(receipt.id, receiptId)))[0]?.day

/** The last day of everything that is kept of a company, by its kind. */
const keptOf = ({ inside }: Company) =>
  inside(
    async (tx) =>
      (await tx.execute(sql`select kind, until::text, due from app.retention order by kind, until`)).rows as {
        kind: string
        until: string
        due: boolean
      }[],
  )

const outcomeOf = (change: Promise<unknown>) =>
  change.then(
    () => 'ok',
    (error) => errorCode(error),
  )

describe.each(PLACES)('a company in %s', (_, place) => {
  test('is made with what was said of it, and starts with what we know, which is little', async () => {
    const { ada, olga } = await companyIn(place)
    const itself = { ...place, distanceUnit: place.country === 'US' ? 'mile' : 'km', taxMode: 'printed' }
    expect(await olga.send('GET', '/companies/current')).toMatchObject({ status: 200, body: itself })
    expect(await ada.send('GET', '/accounting-settings')).toMatchObject({
      status: 200,
      body: { ...itself, retentionYears: null, countryRules: { checked: false, retentionYears: null, sources: [] } },
    })
    const { categories } = await must(ada.send('GET', '/categories'))
    expect(categories).toHaveLength(11)
    const id = randomUUID()
    await must(ada.send('POST', '/categories', { id, name: 'Another one' }))
    const shares = await superDb.select().from(category).where(eq(category.companyId, ada.company))
    expect(new Set(shares.map(({ vatRecoveryPercent }) => vatRecoveryPercent))).toEqual(new Set([0]))
  })

  test('has its own day, whatever the zone of the server', async () => {
    const { olga, inside } = await companyIn(place)
    const zoneOfTheServer = process.env.TZ
    onTestFinished(() => {
      if (zoneOfTheServer === undefined) delete process.env.TZ
      else process.env.TZ = zoneOfTheServer
    })
    // It is never the same day in both.
    for (const zone of ['Pacific/Kiritimati', 'Etc/GMT+12']) {
      process.env.TZ = zone
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
      const today = dayIn(place.timeZone)
      expect(await olga.send('POST', '/expenses', lunch(place, { spentOn: today }))).toMatchObject({ status: 201 })
      // Somebody on the way can be where the next day has begun. Where it has begun nowhere, it is a mistake.
      const furthest = lunch(place, { spentOn: dayIn('Pacific/Kiritimati') })
      expect(await olga.send('POST', '/expenses', furthest)).toMatchObject({ status: 201 })
      const later = lunch(place, { spentOn: dayIn('Pacific/Kiritimati', 1) })
      expect(await olga.send('POST', '/expenses', later)).toEqual({ status: 422, body: { code: 'DATE_IN_FUTURE' } })
    }
    await superDb.update(accountingSettings).set({ retentionYears: 7 })
    const { rows } = await inside((tx) => tx.execute(sql`select years, today::text as day from app.retention_rule`))
    expect(rows).toEqual([{ years: 7, day: dayIn(place.timeZone) }])
  })

  test('opens every page and every list', async () => {
    const { ada, olga, marc, alan } = await companyIn(place)
    await must(olga.send('POST', '/expenses', lunch(place)))
    const day = dayIn(place.timeZone)
    const values: Record<string, string> = { day, from: 'EUR', to: place.currency, currency: 'EUR' }
    type Parameter = { name: string; in: string; required?: boolean }
    const lists = Object.entries(openapi.paths as Record<string, Record<string, { parameters?: Parameter[] }>>)
      .filter(([path, methods]) => methods.get !== undefined && !path.includes('{'))
      .map(([path, methods]) => {
        const needed = (methods.get?.parameters ?? []).filter((each) => each.in === 'query' && each.required)
        const query = new URLSearchParams(needed.map(({ name }) => [name, values[name] ?? '']))
        return `${path.replace(/^\/api/, '')}${needed.length === 0 ? '' : `?${query}`}`
      })
    expect(lists.length).toBeGreaterThan(40)
    for (const list of lists) {
      const answers = await Promise.all([ada, olga, marc, alan].map((person) => person.send('GET', list)))
      const wrong = answers.filter(({ status }) => status >= 500)
      expect(wrong, list).toEqual([])
    }
    for (const page of [
      ...['/accounting-settings', '/rules', '/categories', `/vat-rates?day=${day}`, '/mileage/rates', '/reading'],
      ...['/maps', '/privacy/retention', '/companies/current', '/payments/ready', '/exports/ready'],
    ]) {
      const answers = await Promise.all([ada, alan].map((person) => person.send('GET', page)))
      expect(answers.map(({ status }) => status).toSorted()[0], page).toBe(200)
    }
    expect(await must(ada.send('GET', `/vat-rates?day=${day}`))).toEqual({ country: null, own: [], ownOnOtherDays: [] })
    expect(await must(ada.send('GET', '/mileage/rates'))).toEqual({
      ...{ rates: [], changes: [] },
      country: { options: [], checked: false },
    })
  })

  test('has expenses at home and abroad, and its trips wait for a rate', async () => {
    const company = await companyIn(place)
    const { ada, olga, alan, marc } = company
    const home = lunch(place)
    const abroad = lunch(place, { country: 'DE', currency: place.currency })
    const reportId = await submitted(company, home, abroad)
    await must(marc.send('POST', `/approvals/${reportId}/approve`, await versionOf(reportId)))
    const lines = await superDb.select().from(expenseLine).where(eq(expenseLine.companyId, company.id))
    expect(lines).toHaveLength(2)

    const vehicleId = randomUUID()
    const car = { name: 'My car', registration: 'AB-123', kind: 'car', optionId: null, electric: false }
    await must(olga.send('POST', '/vehicles', { id: vehicleId, ...car }))
    const drive = () => {
      const trip = { vehicleId, spentOn: dayIn(place.timeZone), metres: 100_000, from: 'Here', to: 'There' }
      return olga.send('POST', '/mileage', { id: randomUUID(), ...trip })
    }
    expect(await drive()).toEqual({ status: 422, body: { code: 'MILEAGE_RATE_MISSING' } })
    const rate = { vehicleKind: 'car', fromDay: dayIn(place.timeZone), perKm: '0.5' }
    await must(alan.send('PUT', '/mileage/rates', rate))
    // There is no official rate to go back to.
    expect(await ada.send('PUT', '/mileage/rates', { ...rate, perKm: null })).toEqual({
      status: 422,
      body: { code: 'MILEAGE_RATE_MISSING' },
    })
    const digits = place.currency === 'JPY' ? 0 : 2
    expect(await drive()).toMatchObject({ status: 201 })
    const [trip] = await superDb.select().from(mileageTrip).where(eq(mileageTrip.companyId, company.id))
    // A client that sends metres is understood in a company that counts in miles: 100 km are 62.137 miles.
    const hundredthsOfMile = place.country === 'US' ? 6_214 : null
    expect(trip).toMatchObject({ metres: 100_000, hundredthsOfMile, ruleSource: 'company' })
    const { expenses } = await must(olga.send('GET', '/expenses'))
    expect(expenses).toContainEqual(
      expect.objectContaining({ kind: 'mileage', currency: place.currency, companyAmount: 50 * 10 ** digits }),
    )
  })

  test('never has anything to erase, until it enters a period, which then counts from the start', async () => {
    const company = await companyIn(place)
    const { ada, inside } = company
    const receiptId = await receiptOf(company)
    const unsent = await receiptOf(company)
    const reportId = await submitted(company, lunch(place, { receiptId }))
    expect(await lastDayOf(receiptId)).toBeNull()

    await age(company.id, 60)
    const nothing = { retentionYears: null, reports: 0, others: 0, dueSince: null, leavers: [] }
    expect(await ada.send('GET', '/privacy/retention')).toEqual({ status: 200, body: nothing })
    const { rows } = await inside((tx) => tx.execute(sql`select * from app.erase(${company.id}::uuid, null, 100)`))
    expect(rows).toEqual([{ reports: 0, expenses: 0, receipts: 0 }])

    const keep = (retentionYears: number) => ada.send('PATCH', '/accounting-settings', { retentionYears })
    const sentIn = Number(dayIn(place.timeZone).slice(0, 4)) - 60
    expect(await keep(1)).toMatchObject({ status: 200, body: { retentionYears: 1 } })
    expect(await lastDayOf(receiptId)).toBe(`${sentIn + 1}-12-31`)
    expect(await lastDayOf(unsent)).toBeNull()
    // Longer than the rules of most countries, and it may be shorter again: no law that we know is behind it.
    expect(await keep(30)).toMatchObject({ status: 200 })
    expect(await lastDayOf(receiptId)).toBe(`${sentIn + 30}-12-31`)
    expect(await keep(7)).toMatchObject({ status: 200, body: { countryRules: { retentionYears: null } } })
    expect(await ada.send('GET', '/privacy/retention')).toMatchObject({
      body: { retentionYears: 7, reports: 1, others: 0, dueSince: `${sentIn + 31}-01-01` },
    })
    const erased = await inside((tx) => tx.execute(sql`select * from app.erase(${company.id}::uuid, null, 100)`))
    expect(erased.rows).toEqual([{ reports: 1, expenses: 1, receipts: 1 }])
    expect((await reportOf(superDb, reportId)).erasedAt).not.toBeNull()
  })

  test('gives a receipt no last day at its review either', async () => {
    const company = await companyIn(place)
    const receiptId = await receiptOf(company)
    await reviewed(company, lunch(place, { receiptId, taxes: [{ label: 'Tax', rate: 1000, amount: 423 }] }))
    expect(await lastDayOf(receiptId)).toBeNull()
    // Of a tax that nobody said comes back, nothing is claimed.
    const lines = await superDb.select().from(expenseLine).where(eq(expenseLine.companyId, company.id))
    expect(lines).toMatchObject([{ bookedGross: 4650, bookedRecoverable: 0 }])
  })

  test('counts what is read this month, and stops at its limit', async () => {
    const company = await companyIn(place)
    const { id, olga, inside } = company
    const LIMIT = 100_000
    await superDb.insert(readingSettings).values({
      ...{ companyId: id, provider: 'anthropic', state: 'working', monthlyTokenLimit: LIMIT },
      ...{ keyEncrypted: 'sealed', keyEnd: '1234' },
    })
    await must(olga.send('POST', '/reading/seen'))
    const used = async (tokens: number, at: SQL) => {
      const receiptId = await seedReceipt(superDb, id, olga.id)
      const [made] = await superDb
        .insert(reading)
        .values({ companyId: id, receiptId, provider: 'anthropic', state: 'failed', reason: 'interrupted' })
        .returning()
      await superDb.insert(readingUse).values({
        ...{ companyId: id, personId: olga.id, readingId: made?.id ?? '' },
        ...{ reservedTokens: tokens, inputTokens: tokens, outputTokens: 0, at },
      })
    }
    const start = sql`date_trunc('month', now() at time zone ${place.timeZone}) at time zone ${place.timeZone}`
    const thisMonth = () => inside(async (tx) => tokensThisMonth(tx, await companyOf(tx, id)))
    await used(5_000, sql`${start} - interval '1 second'`)
    expect(await thisMonth()).toBe(0)
    await used(LIMIT, start)
    expect(await thisMonth()).toBe(LIMIT)

    const receiptId = await receiptOf(company)
    const [row] = await superDb.select().from(receipt).where(eq(receipt.id, receiptId))
    if (!row) throw new Error('The receipt was not found')
    await inside((tx) => afterPrepared(tx, server.deps, row))
    const isOfReceipt = and(eq(reading.companyId, id), eq(reading.receiptId, receiptId))
    expect(await superDb.select().from(reading).where(isOfReceipt)).toMatchObject([
      { state: 'failed', reason: 'company-budget' },
    ])
  })
})

test('a receipt that was sent cannot be erased while its company has no period, by the owner of the tables either', async () => {
  const company = await companyIn(NAIROBI)
  const old = { lockedAt: new Date('1990-01-01T00:00:00Z') }
  const [sent, dated, unsent] = [
    await seedReceipt(superDb, company.id, company.olga.id, old),
    await seedReceipt(superDb, company.id, company.olga.id, { ...old, retainUntil: '2000-12-31' }),
    await seedReceipt(superDb, company.id, company.olga.id),
  ]
  const erase = (id: string) =>
    outcomeOf(withCompany(ownerDb, company.id, (tx) => tx.delete(receipt).where(eq(receipt.id, id))))
  expect(await erase(sent)).toBe('RB013')
  expect(await erase(dated)).toBe('RB013')
  expect(await superDb.$count(receipt, eq(receipt.companyId, company.id))).toBe(3)
  // What was never sent is not kept for the accounts. It goes with whoever has left.
  expect(await erase(unsent)).toBe('ok')

  await must(company.ada.send('PATCH', '/accounting-settings', { retentionYears: 7 }))
  expect(await erase(sent)).toBe('ok')
  expect(await erase(dated)).toBe('ok')
  expect(await superDb.$count(receipt, eq(receipt.companyId, company.id))).toBe(0)
})

test('nor before the period has passed since it was sent, when it has no last day', async () => {
  const company = await companyIn(NAIROBI)
  await must(company.ada.send('PATCH', '/accounting-settings', { retentionYears: 10 }))
  const year = Number(dayIn(NAIROBI.timeZone).slice(0, 4))
  const sentIn = (years: number) => new Date(`${year - years}-06-15T12:00:00Z`)
  const seed = (years: number) => seedReceipt(superDb, company.id, company.olga.id, { lockedAt: sentIn(years) })
  const [today, last, passed] = [await seed(0), await seed(10), await seed(11)]
  const erase = (id: string) =>
    outcomeOf(withCompany(ownerDb, company.id, (tx) => tx.delete(receipt).where(eq(receipt.id, id))))
  expect([await erase(today), await erase(last), await erase(passed)]).toEqual(['RB013', 'RB013', 'ok'])
})

describe('the first period', () => {
  const YEAR = Number(dayIn(NAIROBI.timeZone).slice(0, 4))
  const keep = ({ ada }: Company, retentionYears: number) =>
    ada.send('PATCH', '/accounting-settings', { retentionYears })

  /** A receipt was sent six years ago and again today. Then its owner took it back and put a better photo in its place. */
  async function sentTwice(company: Company): Promise<string> {
    const { olga } = company
    const receiptId = await receiptOf(company)
    const lunchThere = lunch(NAIROBI, { receiptId })
    const reportId = await submitted(company, lunchThere)
    const withdraw = async () => must(olga.send('POST', `/reports/${reportId}/withdraw`, await versionOf(reportId)))
    await age(company.id, 6)
    await withdraw()
    await must(olga.send('POST', `/reports/${reportId}/submit`, { ...(await versionOf(reportId)), explanations: [] }))
    await withdraw()
    const { version, categoryId } = await must(olga.send('GET', `/expenses/${lunchThere.id}`))
    const { id: _, ...same } = lunchThere
    const better = { ...same, categoryId, receiptId: await receiptOf(company), version }
    await must(olga.send('PATCH', `/expenses/${lunchThere.id}`, better))
    return receiptId
  }

  test.each([
    ['from the start', true],
    ['only after that', false],
  ])('counts from the last time that a receipt was sent, entered %s', async (_, isFromTheStart) => {
    const company = await companyIn(NAIROBI)
    if (isFromTheStart) await must(keep(company, 5))
    const receiptId = await sentTwice(company)
    if (!isFromTheStart) await must(keep(company, 5))
    expect(await lastDayOf(receiptId)).toBe(`${YEAR + 5}-12-31`)
    expect(await keptOf(company)).toContainEqual({ kind: 'receipt', until: `${YEAR + 5}-12-31`, due: false })
    const erased = await company.inside((tx) =>
      tx.execute(sql`select * from app.erase(${company.id}::uuid, null, 100)`),
    )
    expect(erased.rows).toMatchObject([{ receipts: 0 }])
    expect(await superDb.$count(receipt, eq(receipt.id, receiptId))).toBe(1)
  })

  test.each(['sent', 'reviewed'])('reaches a receipt that is being %s at the same moment', async (step) => {
    const company = await companyIn(NAIROBI)
    const { olga, alan } = company
    const receiptId = await receiptOf(company)
    const spent = lunch(NAIROBI, { receiptId })
    let act: () => ReturnType<typeof olga.send>
    if (step === 'reviewed') {
      const { review } = await approved(company, spent)
      // Sent in the year before, so that the day of the review is another one.
      await age(company.id, 1)
      act = () => alan.send('POST', '/review/complete', review)
    } else {
      const { categories } = await must(olga.send('GET', '/categories'))
      await must(olga.send('POST', '/expenses', { categoryId: categories[0].id, ...spent }))
      const id = randomUUID()
      await must(olga.send('POST', '/reports', { id, title: 'Visit', expenseIds: [spent.id] }))
      const body = { ...(await versionOf(id)), explanations: [] }
      act = () => olga.send('POST', `/reports/${id}/submit`, body)
    }
    const answers = await superDb.transaction(async (tx) => {
      // Both end by recording what they did, so neither is committed before the other has written.
      await lockLog(tx, company.id)
      const acting = act()
      await untilWaiting(superDb, 1)
      const keeping = keep(company, 10)
      await untilWaiting(superDb, 2)
      return [acting, keeping]
    })
    expect(await Promise.all(answers)).toMatchObject([{ status: 200 }, { status: 200 }])
    expect(await lastDayOf(receiptId)).toBe(`${YEAR + 10}-12-31`)
    await must(keep(company, 1))
    expect(await lastDayOf(receiptId)).toBe(`${YEAR + 10}-12-31`)
  })
})

const FRANCE = { country: 'FR', currency: 'EUR', timeZone: 'Europe/Paris' } satisfies Place
const BOOKS = {
  ...{ employeesAccount: '421000', employeesAccountName: 'Staff', journal: 'EXP', journalName: 'Expenses' },
  siren: '732829320',
}

/** Makes an export of a company in France, and returns how its files are downloaded. */
async function exportOf(company: Company, place: Place) {
  await must(company.alan.send('PATCH', '/accounting-settings', BOOKS))
  const id = randomUUID()
  const reportIds = [await reviewed(company, lunch(place))]
  await must(company.alan.send('POST', '/exports', { id, reportIds }))
  const file = async (query: string) => {
    const { cookie } = company.alan
    const url = `/api/exports/${id}/file?${query}`
    const answer = await server.call('GET', url, { cookie, company: company.id, ip: address() })
    return { status: answer.statusCode, body: answer.body }
  }
  return { id, csv: () => file('format=csv'), fec: () => file('format=fec&closingDate=2099-12-31') }
}

test('a company in France that counts in another currency has no FEC, and is told so', async () => {
  const place = { ...FRANCE, currency: 'CHF' }
  const { csv, fec } = await exportOf(await companyIn(place), place)
  expect(await csv()).toMatchObject({ status: 200 })
  expect(await fec()).toEqual({ status: 422, body: JSON.stringify({ code: 'FEC_ONLY_IN_EUROS' }) })
})

describe('another time zone', () => {
  /** Where each day begins first, and where it begins last: it is never the same day in both. */
  const [FIRST, LAST] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']
  const move = ({ ada }: Company, timeZone: string) =>
    must(ada.send('PATCH', '/companies/current/settings', { timeZone }))

  const validDates = (fec: string) =>
    new Set(
      fec
        .trimEnd()
        .split('\r\n')
        .slice(1)
        .map((line) => line.split('\t')[15]),
    )

  test.each([
    ['west', FIRST, LAST],
    ['east', LAST, FIRST],
  ])('further %s leaves the FEC of an export as it was', async (_, from, to) => {
    const place = { ...FRANCE, timeZone: from as TimeZone }
    const company = await companyIn(place)
    const { fec } = await exportOf(company, place)
    const before = await fec()
    expect(before.status).toBe(200)
    await move(company, to)
    expect(await fec()).toEqual(before)
    await move(company, from)
    expect(await fec()).toEqual(before)
  })

  test('leaves the FEC of an export of version 1.0 as it was too, which wrote no day of validation', async () => {
    const company = await companyIn(FRANCE)
    const { id, fec } = await exportOf(company, FRANCE)
    const next = Number(dayIn(FRANCE.timeZone).slice(0, 4)) + 1
    // Already the 16th in Paris.
    const createdAt = new Date(`${next}-06-15T22:30:00Z`)
    await superDb.update(accountingExport).set({ createdAt, validatedOn: null }).where(eq(accountingExport.id, id))
    const before = await fec()
    expect(validDates(before.body)).toEqual(new Set([`${next}0616`]))
    await move(company, LAST)
    expect(await fec()).toEqual(before)
  })

  test('brings nothing that is kept closer to its erasure', async () => {
    const company = await companyIn(TOKYO)
    await must(company.ada.send('PATCH', '/accounting-settings', { retentionYears: 7 }))
    const reportId = await submitted(company, lunch(TOKYO))
    // The first hour of 2027 in Tokyo, and still 2026 in Los Angeles.
    await superDb.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = 'replica'`)
      const at = '2027-01-01T01:00:00+09:00'
      await tx.execute(sql`update app.report set submitted_at = ${at} where id = ${reportId}`)
      await tx.execute(sql`update app.report_submission set at = ${at} where report_id = ${reportId}`)
      await tx.execute(sql`update app.expense set locked_at = ${at}, updated_at = ${at} where report_id = ${reportId}`)
    })
    const kept = [{ kind: 'report', until: '2034-12-31', due: false }]
    expect(await keptOf(company)).toEqual(kept)
    await move(company, 'America/Los_Angeles')
    expect(await keptOf(company)).toEqual(kept)
  })

  test('lets the last day of a period end everywhere before anything of it is due', async () => {
    const company = await companyIn(TOKYO)
    await must(company.ada.send('PATCH', '/accounting-settings', { retentionYears: 7 }))
    const today = async () =>
      (await company.inside((tx) => tx.execute(sql`select today::text from app.retention_rule`))).rows
    expect(await today()).toEqual([{ today: dayIn('Asia/Tokyo') }])
    // A move to the east, where the day is another one than where it ends last. It stays so after the way back.
    for (const zone of [FIRST, 'Asia/Tokyo']) {
      await move(company, zone)
      expect(await today()).toEqual([{ today: dayIn('Etc/GMT+12') }])
    }
  })

  test('moves a report that is reviewed and not exported to the month that its review has there', async () => {
    const company = await companyIn(FRANCE)
    const reportId = await reviewed(company, lunch(FRANCE))
    const reviewedAt = new Date('2026-12-31T22:28:00Z')
    await superDb.update(report).set({ reviewedAt }).where(eq(report.id, reportId))
    const months = async () => (await must(company.alan.send('GET', '/exports/ready'))).months
    expect(await months()).toMatchObject([{ month: '2026-12' }])
    await move(company, 'Asia/Tokyo')
    expect(await months()).toMatchObject([{ month: '2027-01' }])
  })
})

describe('two companies', () => {
  test('see their own settings and period alone, as the role of the application', async () => {
    const [tokyo, nairobi] = [await companyIn(TOKYO), await companyIn(NAIROBI)]
    const ruleIn = async ({ inside }: Company) =>
      (await inside((tx) => tx.execute(sql`select company_id as id, years, time_zone as zone from app.retention_rule`)))
        .rows
    for (const company of [tokyo, nairobi]) await must(company.ada.send('GET', '/accounting-settings'))
    expect(await ruleIn(tokyo)).toEqual([])
    await must(nairobi.ada.send('PATCH', '/accounting-settings', { retentionYears: 7 }))
    expect(await ruleIn(tokyo)).toEqual([])
    expect(await ruleIn(nairobi)).toEqual([{ id: nairobi.id, years: 7, zone: 'Africa/Nairobi' }])
    // Without a company, there is nothing.
    expect((await server.deps.db.execute(sql`select * from app.retention_rule`)).rows).toEqual([])

    const settingsOf = ({ id }: Company) =>
      superDb.select().from(companySettings).where(eq(companySettings.companyId, id))
    const before = await settingsOf(nairobi)
    const change = { timeZone: 'Asia/Seoul', distanceUnit: 'mile', taxMode: 'rates' } as const
    const changed = await tokyo.inside((tx) => tx.update(companySettings).set(change).returning())
    expect(changed).toMatchObject([{ companyId: tokyo.id, ...change }])
    const others = await tokyo.inside((tx) =>
      tx.update(companySettings).set(change).where(eq(companySettings.companyId, nairobi.id)).returning(),
    )
    expect(others).toEqual([])
    expect(await settingsOf(nairobi)).toEqual(before)
    expect(await tablesWithoutForcedRls(superDb)).toEqual([])
  })

  test('the view asks as whoever reads it, so that the rows of a company stay its own', async () => {
    const { rows } = await superDb.execute<{ options: string[] }>(
      sql`select reloptions as options from pg_class where oid = 'app.retention_rule'::regclass`,
    )
    expect(rows).toEqual([{ options: ['security_invoker=true'] }])
  })
})

test('a company writes its own rates of taxes, up to all of the price', async () => {
  const { alan, olga } = await companyIn({ ...NAIROBI, taxMode: 'rates' })
  const from = dayIn(NAIROBI.timeZone, -1)
  const add = (rate: number) => alan.send('POST', '/vat-rates', { id: randomUUID(), rate, label: `At ${rate}`, from })
  expect(await add(1600)).toMatchObject({ status: 201 })
  expect(await add(10_000)).toMatchObject({ status: 201 })
  expect(await add(10_001)).toEqual({ status: 400, body: { code: 'INVALID_REQUEST' } })
  const spent = lunch(NAIROBI, { taxes: undefined, lines: [{ vatRate: 10_000, gross: 4650 }] })
  expect(await olga.send('POST', '/expenses', spent)).toMatchObject({ status: 201 })
})

describe('what is said of a company', () => {
  test('is required where we have no rules, and each refusal names what is missing or unknown', async () => {
    const { cookie } = await someone('Ada')
    const inTokyo = { name: 'Acme', locale: 'en', ...TOKYO }
    const refused = (code: string) => ({ status: 422, body: { code } })
    expect(await create(cookie, { ...inTokyo, currency: undefined })).toEqual(refused('CURRENCY_REQUIRED'))
    expect(await create(cookie, { ...inTokyo, timeZone: undefined })).toEqual(refused('TIME_ZONE_REQUIRED'))
    expect(await create(cookie, { ...inTokyo, currency: 'DEM' })).toEqual(refused('UNKNOWN_CURRENCY'))
    for (const timeZone of ['Tokyo', 'Japan', 'Asia/tokyo', '+09:00', 'Mars/Olympus+5']) {
      expect(await create(cookie, { ...inTokyo, timeZone }), timeZone).toEqual(refused('UNKNOWN_TIME_ZONE'))
    }
  })

  test('has the defaults of the country with rules, and any of them can be another one', async () => {
    const usual = await companyIn({ country: 'FR' })
    const french = { country: 'FR', currency: 'EUR', timeZone: 'Europe/Paris', distanceUnit: 'km', taxMode: 'rates' }
    expect(await must(usual.olga.send('GET', '/companies/current'))).toMatchObject(french)
    expect((await must(usual.ada.send('GET', '/mileage/rates'))).country.options).not.toEqual([])

    const chosen = { ...french, currency: 'CHF', timeZone: 'Indian/Reunion', distanceUnit: 'mile', taxMode: 'printed' }
    const other = await companyIn(chosen)
    expect(await must(other.olga.send('GET', '/companies/current'))).toMatchObject(chosen)
    // The official rates are in euros. In francs they would be other amounts.
    expect((await must(other.ada.send('GET', '/mileage/rates'))).country.options).toEqual([])
  })

  test('can be Kosovo, which is in no list of ISO 3166', async () => {
    const pristina: Place = { country: 'XK', currency: 'EUR', timeZone: 'Europe/Belgrade' }
    const { olga } = await companyIn(pristina)
    expect(await olga.send('POST', '/expenses', lunch(pristina))).toMatchObject({ status: 201 })
  })

  test('can be any time zone that Node.js lists, because the database knows it too', async () => {
    const { rows } = await superDb.execute<{ name: string }>(sql`select name from pg_timezone_names`)
    const known = new Set(rows.map(({ name }) => name))
    expect(['UTC', ...Intl.supportedValuesOf('timeZone')].filter((zone) => !known.has(zone))).toEqual([])
  })
})
