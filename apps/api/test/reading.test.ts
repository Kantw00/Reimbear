import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import type { Role } from '@reimbear/core'
import { createClaudeReader, EXPENSE_KINDS, type KeptReading, type ReceiptReader } from '@reimbear/reading'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { reading, readingSettings, readingUse } from '../src/db/accounting-schema.ts'
import { authUser, membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { category, notice, personSettings, settingChange } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import type { Attempt } from '../src/jobs/queue.ts'
import { tokensThisMonth } from '../src/reading/budget.ts'
import { runReading } from '../src/reading/run.ts'
import { saveKey } from '../src/reading/service.ts'
import { prepareReceipt } from '../src/receipts/prepare.ts'
import { queuedEmails, seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import {
  type FakeProvider,
  fails,
  LUNCH_FIELDS,
  type Reply,
  reads,
  says,
  startFakeProvider,
} from './support/reading-provider.ts'
import { attempt, type Someone, sendReceipt } from './support/receipts.ts'
import { actionsOf } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

type Server = Awaited<ReturnType<typeof startTestServer>>

const KEY = 'the-key-of-the-company-1234'
const sure = <T>(value: T) => ({ value, certain: true })
const USED = { inputTokens: 1300, outputTokens: 180 }
/** The most that a receipt of one page can take: an image, 4,800 for the instruction and the longest answer. */
const ONE_PAGE = 4_784 + 4_800 + 4_096
const FIVE_PAGES = 5 * 4_784 + 4_800 + 4_096

let database: TestDatabase
let superDb: Db
let server: Server
let provider: FakeProvider

/** Lets a server read with the provider of the tests. */
function useProvider({ deps }: Server, options: { timeoutMs?: number } = {}): void {
  deps.readerFor = ({ apiKey }) => createClaudeReader({ apiKey, baseUrl: provider.url, ...options })
}

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  provider = await startFakeProvider()
})

afterAll(async () => {
  await provider?.close()
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(() => {
  vi.restoreAllMocks()
  useProvider(server)
  provider.reply = reads()
  provider.received.length = 0
})

/** Each request comes from another address, so that the limits of the routes stay out of the way. */
let clients = 0
const send = async (person: Someone, method: string, path = '', body?: object, on = server) => {
  clients++
  const ip = `10.0.${clients >> 8}.${clients & 255}`
  const answer = await on.call(method, `/api/reading${path}`, { ...person, body, ip })
  return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
}
const refused = (status: number, code: string) => ({ status, body: { code } })

async function newPerson(company: string, roles: Role[] = ['employee'], name = 'Ada Moreau'): Promise<Someone> {
  const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name, secondFactor: true })
  await seedMember(superDb, company, id, roles)
  return { id, company, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

/** A company that reads receipts, with an administrator and an employee who saw who receives the images. */
async function newCompany({ key = true, seen = true } = {}) {
  const { id } = await seedCompany(superDb, { name: 'Moulin Bleu SA' })
  const admin = await newPerson(id, ['admin'], 'Zoé Admin')
  const ada = await newPerson(id)
  if (key) expect(await send(admin, 'PUT', '/key', { key: KEY })).toEqual({ status: 200, body: { state: 'working' } })
  if (seen) await see(ada)
  provider.received.length = 0
  return { id, admin, ada }
}
const see = async (person: Someone) => expect(await send(person, 'POST', '/seen')).toEqual({ status: 204, body: null })

/** The pages that a file is drawn as, which start as a WebP does. */
const page = (text: string) => ({ bytes: Buffer.from(`RIFF\0\0\0\0WEBP${text}`, 'latin1'), width: 600, height: 800 })
const drawAs = (pages: string[], on = server) =>
  vi.spyOn(on.deps.renderer, 'render').mockResolvedValue({ ok: true, pages: pages.map(page), pageCount: pages.length })

/** Sends a receipt and draws its pages. Returns its id. */
async function upload(person: Someone, pages: string[] = ['one'], on = server): Promise<string> {
  drawAs(pages, on)
  const { id, answer } = await sendReceipt(on.call, person, Buffer.from(`\xff\xd8\xff${randomUUID()}`, 'latin1'))
  expect(answer.statusCode).toBe(201)
  await prepareReceipt(on.deps, { kind: 'receipt.prepare', companyId: person.company, receiptId: id }, attempt())
  return id
}

const readingOf = async (receiptId: string) =>
  (await superDb.select().from(reading).where(eq(reading.receiptId, receiptId)))[0]
const useOf = async (receiptId: string) => {
  const row = await readingOf(receiptId)
  return (
    await superDb
      .select()
      .from(readingUse)
      .where(eq(readingUse.readingId, row?.id ?? ''))
  )[0]
}
async function jobOf({ company }: Someone, receiptId: string) {
  const row = await readingOf(receiptId)
  if (!row) throw new Error('The receipt has no reading')
  return { kind: 'reading.run', companyId: company, readingId: row.id } as const
}
const run = async (person: Someone, receiptId: string, options: Partial<Attempt> = {}, on = server) =>
  runReading(on.deps, await jobOf(person, receiptId), { ...attempt(), ...options })
const noticesOf = (company: string, kind: string) =>
  superDb
    .select({ userId: notice.userId, data: notice.data })
    .from(notice)
    .where(and(eq(notice.companyId, company), eq(notice.kind, kind)))
const settingsOf = async (company: string) =>
  (await superDb.select().from(readingSettings).where(eq(readingSettings.companyId, company)))[0]

/** A reader that does something else than ask the provider. */
const replaceReader = (read: ReceiptReader['read']) => {
  server.deps.readerFor = () => ({ name: 'Test', read, checkKey: async () => ({ ok: true }) })
}

const logInto = (lines: string[]) =>
  new Writable({
    write: (chunk, _encoding, done) => {
      lines.push(String(chunk))
      done()
    },
  })

describe('the key', () => {
  test('is tested and kept encrypted, and only its end is shown again', async () => {
    const { id, admin, ada } = await newCompany({ key: false })
    const off = { on: false, provider: 'anthropic' }
    const limits = { monthlyTokenLimit: 10_000_000, dailyPerPerson: 50, months: [] }
    const notYet = { ...off, state: 'off', keyOf: 'company', keyEnd: null, ...limits }
    expect(await send(admin, 'GET')).toEqual({ status: 200, body: notYet })

    expect(await send(admin, 'PUT', '/key', { key: KEY })).toEqual({ status: 200, body: { state: 'working' } })
    expect(provider.received).toHaveLength(1)
    const now = { ...notYet, on: true, state: 'working', keyEnd: '1234' }
    expect(await send(admin, 'GET')).toEqual({ status: 200, body: now })
    const accountant = await newPerson(id, ['accountant'])
    expect(await send(accountant, 'GET')).toEqual({ status: 200, body: now })
    expect(await send(ada, 'GET')).toEqual({ status: 200, body: { on: true, provider: 'anthropic' } })

    const stored = await settingsOf(id)
    expect(stored).toMatchObject({ setBy: admin.id, testedAt: expect.any(Date), keyEnd: '1234' })
    expect(stored?.keyEncrypted).toMatch(/^v1\./)
    expect(await noticesOf(id, 'reading-key-changed')).toEqual([{ userId: admin.id, data: {} }])
  })

  test('is not kept when the provider refuses it, and waits for a test when the provider is away', async () => {
    const { id, admin } = await newCompany({ key: false })
    provider.reply = fails(401)
    expect(await send(admin, 'PUT', '/key', { key: KEY })).toEqual(refused(422, 'KEY_REFUSED'))
    provider.reply = fails(402)
    expect(await send(admin, 'PUT', '/key', { key: KEY })).toEqual(refused(422, 'NO_CREDIT'))
    expect((await settingsOf(id))?.keyEncrypted ?? null).toBeNull()
    expect(await send(admin, 'POST', '/test')).toEqual(refused(409, 'READING_KEY_MISSING'))

    provider.reply = fails(500)
    expect(await send(admin, 'PUT', '/key', { key: KEY })).toEqual(refused(422, 'PROVIDER_DOWN'))
    expect(await settingsOf(id)).toMatchObject({ state: 'untested', keyEnd: '1234', testedAt: null })
    provider.reply = reads()
    expect(await send(admin, 'POST', '/test')).toEqual({ status: 200, body: { state: 'working' } })
    // A provider that is away says nothing of a key that worked.
    provider.reply = fails(500)
    expect(await send(admin, 'POST', '/test')).toEqual(refused(422, 'PROVIDER_DOWN'))
    expect(await settingsOf(id)).toMatchObject({ state: 'working' })
    provider.reply = fails(402)
    expect(await send(admin, 'POST', '/test')).toEqual(refused(422, 'NO_CREDIT'))
    expect(await settingsOf(id)).toMatchObject({ state: 'no-credit' })
    expect((await actionsOf(superDb, id)).at(-1)).toBe('reading.refused')
  })

  test('is replaced and removed, and the history says so without it', async () => {
    const { id, admin } = await newCompany()
    await send(admin, 'PUT', '/key', { key: 'another-key-of-the-company-5678' })
    expect(await send(admin, 'DELETE', '/key')).toEqual({ status: 200, body: { state: 'off' } })
    expect(await settingsOf(id)).toMatchObject({ keyEncrypted: null, keyEnd: null, state: 'off' })
    const changes = await superDb
      .select({ area: settingChange.area, before: settingChange.before, after: settingChange.after })
      .from(settingChange)
      .where(eq(settingChange.companyId, id))
      .orderBy(settingChange.at)
    expect(changes).toEqual([
      { area: 'reading', before: null, after: { keyEnd: '1234' } },
      { area: 'reading', before: { keyEnd: '1234' }, after: { keyEnd: '5678' } },
      { area: 'reading', before: { keyEnd: '5678' }, after: null },
    ])
    expect(await actionsOf(superDb, id)).toEqual(Array(3).fill('settings.changed'))
    expect(await send(admin, 'DELETE', '/key')).toEqual({ status: 200, body: { state: 'off' } })
    expect(await actionsOf(superDb, id)).toHaveLength(3)
  })

  test('is for administrators, also for one who lost the right during the test of the key', async () => {
    const { id, admin, ada } = await newCompany({ key: false })
    expect(await send(ada, 'PUT', '/key', { key: KEY })).toEqual(refused(403, 'FORBIDDEN'))
    const other = await newPerson(id, ['admin'])
    provider.reply = (response) => {
      superDb
        .update(membership)
        .set({ roles: ['employee'] })
        .where(and(eq(membership.companyId, id), eq(membership.userId, other.id)))
        .then(() => reads()(response))
    }
    expect(await send(other, 'PUT', '/key', { key: KEY })).toEqual(refused(403, 'FORBIDDEN'))
    expect((await settingsOf(id))?.keyEncrypted ?? null).toBeNull()
    const member = { userId: admin.id, companyId: id, memberId: '', roles: [], sessionId: '' }
    expect(await saveKey(server.deps, member, KEY)).toBe('working')
  })

  test.each(['', 'short', 'the key of the company 1234', `${KEY}\n`, 'é'.repeat(30)])('cannot be %j', async (key) => {
    const { admin } = await newCompany({ key: false })
    expect(await send(admin, 'PUT', '/key', { key })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(provider.received).toEqual([])
  })
})

describe('the budget', () => {
  test('is set by an administrator, and the history keeps it', async () => {
    const { id, admin, ada } = await newCompany()
    expect(await send(admin, 'PATCH', '', { monthlyTokenLimit: 5_000_000, dailyPerPerson: 50 })).toEqual({
      status: 200,
      body: { state: 'working' },
    })
    expect((await send(admin, 'GET')).body).toMatchObject({ monthlyTokenLimit: 5_000_000, dailyPerPerson: 50 })
    const [change] = await superDb
      .select()
      .from(settingChange)
      .where(and(eq(settingChange.companyId, id), sql`${settingChange.before} ? 'monthlyTokenLimit'`))
    expect(change).toMatchObject({
      before: { monthlyTokenLimit: 10_000_000 },
      after: { monthlyTokenLimit: 5_000_000 },
    })
    expect(await send(admin, 'PATCH', '', { dailyPerPerson: -1 })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await send(ada, 'PATCH', '', { dailyPerPerson: 1 })).toEqual(refused(403, 'FORBIDDEN'))
  })

  test('for three readings gives three when ten receipts come at once, and is told once', async () => {
    const { id, admin, ada } = await newCompany()
    await send(admin, 'PATCH', '', { monthlyTokenLimit: 3 * ONE_PAGE })
    // The previews of one person are held back when more than five are drawn at once.
    const ben = await newPerson(id)
    await see(ben)
    const people = [ada, ben].flatMap((person) => Array<Someone>(5).fill(person))
    const receipts = await Promise.all(people.map((person) => upload(person)))
    const rows = await Promise.all(receipts.map(readingOf))
    const made = rows.map((row) => [row?.state, row?.reason])
    expect(made.filter(([state]) => state === 'waiting')).toHaveLength(3)
    expect(made.filter(([state, reason]) => state === 'failed' && reason === 'company-budget')).toHaveLength(7)
    expect(await superDb.$count(readingUse, eq(readingUse.companyId, id))).toBe(3)
    expect(await noticesOf(id, 'reading-budget')).toEqual([
      { userId: admin.id, data: expect.objectContaining({ percent: '100' }) },
    ])
  })

  test('is told at 80%, by what was used and not by what was reserved', async () => {
    const { id, admin, ada } = await newCompany()
    // Six readings use 8,880 tokens, and seven 10,360.
    await send(admin, 'PATCH', '', { monthlyTokenLimit: 12_500 })
    const toldAfter: number[] = []
    for (let count = 1; count <= 7; count++) {
      // What is reserved for the last ones no longer fits, so they are given room for a moment.
      await superDb.update(readingSettings).set({ monthlyTokenLimit: 100_000 }).where(eq(readingSettings.companyId, id))
      const receiptId = await upload(ada)
      await superDb.update(readingSettings).set({ monthlyTokenLimit: 12_500 }).where(eq(readingSettings.companyId, id))
      await run(ada, receiptId)
      toldAfter.push((await noticesOf(id, 'reading-budget')).length)
    }
    expect(toldAfter).toEqual([0, 0, 0, 0, 0, 0, 1])
    expect((await noticesOf(id, 'reading-budget'))[0]?.data).toMatchObject({ percent: '80' })
    const emails = (await queuedEmails(superDb, 'reading-budget')).filter((email) => email.companyId === id)
    expect(emails).toMatchObject([{ data: { percent: '80' } }])
  })

  test('of a person is so many readings a day, whatever the pages, and that of others stays', async () => {
    const { id, admin, ada } = await newCompany()
    const ben = await newPerson(id)
    await see(ben)
    await send(admin, 'PATCH', '', { dailyPerPerson: 2 })
    const five = ['1', '2', '3', '4', '5']
    const mine = [await upload(ada, five), await upload(ada, five), await upload(ada, five)]
    expect((await Promise.all(mine.map(readingOf))).map((row) => row?.reason)).toEqual([null, null, 'person-budget'])
    expect((await useOf(mine[0] ?? ''))?.reservedTokens).toBe(FIVE_PAGES)
    // What was read yesterday, or last month, is no longer counted.
    await superDb.update(readingUse).set({ at: sql`now() - interval '32 days'` }).where(eq(readingUse.companyId, id))
    expect(await readingOf(await upload(ada, five))).toMatchObject({ state: 'waiting' })

    await send(admin, 'PATCH', '', { monthlyTokenLimit: 2 * FIVE_PAGES })
    expect(await readingOf(await upload(ben, five))).toMatchObject({ state: 'waiting' })
    expect(await readingOf(await upload(ben, five))).toMatchObject({ state: 'failed', reason: 'company-budget' })
  })

  test('shows what each month took, and about how many dollars', async () => {
    const { admin, ada } = await newCompany()
    await run(ada, await upload(ada))
    provider.reply = reads({ is_receipt: false })
    await run(ada, await upload(ada))
    // 2,600 tokens at 10 cents a million, and 360 at 50.
    const month = expect.stringMatching(/^\d{4}-\d\d$/)
    expect((await send(admin, 'GET')).body.months).toEqual([
      { month, read: 1, failed: 1, inputTokens: 2600, outputTokens: 360, estimatedDollars: '0.00044' },
    ])
  })
})

describe('reading a receipt', () => {
  test('fills the fields, finds the category and counts the tokens', async () => {
    const { id, ada } = await newCompany()
    const receiptId = await upload(ada)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'waiting', attempts: 0 })
    expect(await useOf(receiptId)).toMatchObject({ personId: ada.id, reservedTokens: ONE_PAGE, inputTokens: null })
    await run(ada, receiptId)

    const [meals] = await superDb
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.companyId, id), eq(category.kind, 'meal')))
    const answer = await server.call('GET', `/api/receipts/${receiptId}`, ada)
    expect(answer.json().reading).toEqual({
      state: 'done',
      reason: null,
      fields: { ...LUNCH_FIELDS, categoryId: meals?.id, facts: {} },
    })
    expect(await readingOf(receiptId)).toMatchObject({ attempts: 1, finishedAt: expect.any(Date) })
    expect(await useOf(receiptId)).toMatchObject(USED)
  })

  test('sends the images and nothing that names the person, the company or the file', async () => {
    const { id, ada } = await newCompany()
    const pages = ['page-one', 'page-two', 'page-three', 'page-four', 'page-five', 'page-six', 'page-seven']
    const receiptId = await upload(ada, pages)
    expect((await useOf(receiptId))?.reservedTokens).toBe(FIVE_PAGES)
    const row = await readingOf(receiptId)
    await run(ada, receiptId)

    const [request, ...others] = provider.received
    expect(others).toEqual([])
    const { system, messages, output_config } = JSON.parse(request?.body ?? '')
    const blocks: { type: string; text?: string; source?: { media_type: string; data: string } }[] = messages[0].content
    const images = blocks.filter(({ type }) => type === 'image')
    expect(images.map(({ source }) => source?.media_type)).toEqual(Array(5).fill('image/webp'))
    expect(
      images.map(({ source }) =>
        Buffer.from(source?.data ?? '', 'base64')
          .toString('latin1')
          .slice(12),
      ),
    ).toEqual(pages.slice(0, 5))
    expect(blocks.filter(({ type }) => type === 'text').map(({ text }) => text)).toEqual([
      ...[1, 2, 3, 4, 5].map((number) => `Page ${number}:`),
      'Read this document.',
    ])
    expect(messages).toHaveLength(1)
    // The kinds are the same for every company.
    expect(JSON.stringify(output_config)).toContain(EXPENSE_KINDS.join('","'))

    const people = await superDb.execute<{ name: string; email: string }>(
      sql`select name, email from app.member where company_id = ${id}`,
    )
    const categories = await superDb.select({ name: category.name }).from(category).where(eq(category.companyId, id))
    const names = [...people.rows.flatMap(({ name, email }) => [name, email]), ...categories.map(({ name }) => name)]
    const ids = [id, ada.id, receiptId, row?.id ?? '']
    const said = JSON.stringify([request?.headers, system, output_config, messages[0].content.at(-1)])
    for (const each of [...names, ...ids, 'Moulin Bleu', 'lunch.jpg', new Date().toISOString().slice(0, 10)]) {
      expect(said.includes(each), each).toBe(false)
    }
  })

  test('completes a day without a year, and leaves it to the person to confirm', async () => {
    const { id, ada } = await newCompany()
    provider.reply = reads({ date: { value: null, certain: false }, date_printed: '24 déc.', month_day: '12-24' })
    const receiptId = await upload(ada)
    await superDb.execute(
      sql`update app.receipt set received_at = '2026-01-05T10:00:00Z' where company_id = ${id} and id = ${receiptId}`,
    )
    await run(ada, receiptId)
    expect((await readingOf(receiptId))?.fields).toMatchObject({
      date: { value: '2025-12-24', certain: false },
      datePrinted: '24 déc.',
    })
  })

  test('keeps what an expense can say for a policy, for the category that it proposes', async () => {
    const { id, ada } = await newCompany()
    const factsAfter = async (changes: object) => {
      const receiptId = await upload(ada)
      provider.reply = reads(changes)
      await run(ada, receiptId)
      const fields = (await readingOf(receiptId))?.fields as KeptReading
      for (const raw of ['time', 'stay', 'journey']) expect(fields).not.toHaveProperty(raw)
      return fields.facts
    }
    const zurich = { city: 'Zurich, CH', nights: 3, certain: true }
    expect(await factsAfter({ kind: sure('hotel'), stay: zurich, time: '11:02' })).toEqual({
      city: sure({ name: 'Zurich', id: 2657896 }),
      nights: sure(3),
    })
    expect(await factsAfter({ time: '20:14' })).toEqual({ meal: sure('dinner') })
    expect(await factsAfter({ kind: sure('taxi'), time: '20:14' })).toEqual({})
    // An answer as it was before there were policies.
    expect(await factsAfter({})).toEqual({})

    // The category for trains takes a flight, and the names of the cities are in the language of the person.
    await superDb.update(authUser).set({ locale: 'de' }).where(eq(authUser.id, ada.id))
    const journey = { by: 'flight', from: 'GVA', to: 'JFK', departure: '2027-02-15', booked: '2026-11-13' }
    expect(await factsAfter({ kind: sure('flight'), journey: { ...journey, certain: false } })).toEqual({
      travelsBy: { value: 'flight', certain: false },
      fromCity: { value: { name: 'Genf', id: 2660646 }, certain: false },
      toCity: { value: { name: 'New York', id: 5128581 }, certain: false },
      bookedOn: { value: '2026-11-13', certain: false },
      departsOn: { value: '2027-02-15', certain: false },
    })
    expect(provider.received).toHaveLength(5)

    // Without a category for meals, no meal is asked for.
    await superDb.update(category).set({ kind: null }).where(eq(category.companyId, id))
    expect(await factsAfter({ time: '20:14' })).toEqual({})
  })

  test('takes the day that has begun for a person ahead of their company, and doubts only a later one', async () => {
    const { id, ada } = await newCompany()
    const place = { country: 'US', currency: 'USD', timeZone: 'America/Los_Angeles' } as const
    await superDb.update(companySettings).set(place).where(eq(companySettings.companyId, id))
    // Half past midnight on 1 January in Auckland, and still the morning before in Los Angeles.
    const now = new Date('2026-12-31T11:30:00Z')
    const dateOf = async (changes: object) => {
      const receiptId = await upload(ada)
      await superDb.execute(
        sql`update app.receipt set received_at = ${now.toISOString()} where company_id = ${id} and id = ${receiptId}`,
      )
      provider.reply = reads(changes)
      vi.useFakeTimers({ toFake: ['Date'], now })
      try {
        await run(ada, receiptId)
      } finally {
        vi.useRealTimers()
      }
      return ((await readingOf(receiptId))?.fields as KeptReading | null)?.date
    }
    const printed = (day: string) => ({ date: { value: day, certain: true } })
    const undated = (monthDay: string) => ({ date: { value: null, certain: false }, month_day: monthDay })

    expect(await dateOf(undated('01-01'))).toEqual({ value: '2027-01-01', certain: false })
    expect(await dateOf(undated('01-02'))).toEqual({ value: '2026-01-02', certain: false })
    expect(await dateOf(printed('2027-01-01'))).toEqual({ value: '2027-01-01', certain: true })
    expect(await dateOf(printed('2027-01-02'))).toEqual({ value: '2027-01-02', certain: false })
  })

  test('doubts what cannot be right, whoever read it', async () => {
    const { ada } = await newCompany()
    const total = { value: 0, certain: true }
    replaceReader(async () => ({ ok: true, fields: { ...LUNCH_FIELDS, total }, usage: USED }))
    const receiptId = await upload(ada)
    await run(ada, receiptId)
    expect((await readingOf(receiptId))?.fields).toMatchObject({ total: { value: 0, certain: false } })
  })

  test('does not start without a key, nor before the person knows who receives the images', async () => {
    const jobs = () => superDb.$count(reading)
    const before = await jobs()
    const keyless = await newCompany({ key: false })
    await upload(keyless.ada)
    const { id, ada } = await newCompany({ seen: false })
    await upload(ada)
    expect(await jobs()).toBe(before)
    expect(await superDb.$count(readingUse, eq(readingUse.companyId, id))).toBe(0)
    expect(provider.received).toEqual([])

    await see(ada)
    const [first] = await superDb.select().from(personSettings).where(eq(personSettings.userId, ada.id))
    await see(ada)
    const [again] = await superDb.select().from(personSettings).where(eq(personSettings.userId, ada.id))
    expect(again?.readingSeenAt).toEqual(first?.readingSeenAt)
    expect(await readingOf(await upload(ada))).toMatchObject({ state: 'waiting' })
  })

  test('happens once when its job runs twice, one after the other or at the same time', async () => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    await Promise.all([run(ada, receiptId), run(ada, receiptId)])
    await run(ada, receiptId, { number: 2 })
    expect(provider.received).toHaveLength(1)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'done', attempts: 1 })
  })

  test('gives nothing back for a receipt that was deleted meanwhile', async () => {
    const { id, ada } = await newCompany()
    const receiptId = await upload(ada)
    const job = await jobOf(ada, receiptId)
    provider.reply = (response) => {
      void server.call('DELETE', `/api/receipts/${receiptId}`, ada).then(() => reads()(response))
    }
    await run(ada, receiptId)
    expect(await readingOf(receiptId)).toBeUndefined()
    const uses = await superDb.select().from(readingUse).where(eq(readingUse.companyId, id))
    expect(uses).toMatchObject([{ readingId: job.readingId, personId: ada.id, ...USED }])
    // Its job may come once more.
    await runReading(server.deps, job, attempt())
    expect(provider.received).toHaveLength(1)
  })
})

describe('when it fails', () => {
  test.each([
    ['busy', 529],
    ['provider-down', 500],
  ])('it is tried again if the provider is %s, and given up after the last time', async (reason, status) => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    provider.reply = fails(status)
    await expect(run(ada, receiptId)).rejects.toThrow('The receipt could not be read')
    expect(await readingOf(receiptId)).toMatchObject({ state: 'waiting', reason, finishedAt: null })
    expect(await useOf(receiptId)).toMatchObject({ inputTokens: null })

    await run(ada, receiptId, { number: 4, last: true })
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason, attempts: 4 })
    // Nothing was billed, so nothing stays reserved.
    expect(await useOf(receiptId)).toMatchObject({ inputTokens: 0, outputTokens: 0 })

    const other = await upload(ada)
    await expect(run(ada, other)).rejects.toThrow()
    provider.reply = reads()
    await run(ada, other, { number: 2 })
    expect(await readingOf(other)).toMatchObject({ state: 'done', reason: null })
  })

  test.each<[string, Reply, object]>([
    ['declined', fails(400), { inputTokens: 0, outputTokens: 0 }],
    ['too-large', fails(413), { inputTokens: 0, outputTokens: 0 }],
    ['not-a-receipt', reads({ is_receipt: false }), USED],
    ['unreadable-answer', says('I cannot'), USED],
  ])('for the reason %s, that is final, and the answer is billed or not', async (reason, reply, used) => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    provider.reply = reply
    await run(ada, receiptId)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason, fields: null })
    expect(await useOf(receiptId)).toMatchObject(used)
  })

  test.each([
    ['key-refused', 'refused', 401],
    ['no-credit', 'no-credit', 402],
  ])(
    'for the reason %s, the company reads no more until the key works, and is told once',
    async (reason, state, status) => {
      const { id, admin, ada } = await newCompany()
      const receipts = [await upload(ada), await upload(ada), await upload(ada)]
      provider.reply = fails(status)
      await Promise.all(receipts.slice(0, 2).map((receiptId) => run(ada, receiptId)))
      const asked = provider.received.length
      await run(ada, receipts[2] ?? '')
      expect(provider.received).toHaveLength(asked)
      for (const receiptId of receipts) expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason })

      expect(await settingsOf(id)).toMatchObject({ state })
      expect(await noticesOf(id, 'reading-stopped')).toEqual([{ userId: admin.id, data: {} }])
      expect((await actionsOf(superDb, id)).filter((action) => action === 'reading.refused')).toHaveLength(1)
      expect((await send(ada, 'GET')).body).toEqual({ on: false, provider: 'anthropic' })
      expect(await readingOf(await upload(ada))).toBeUndefined()

      provider.reply = reads()
      expect(await send(admin, 'POST', '/test')).toEqual({ status: 200, body: { state: 'working' } })
      expect(await readingOf(await upload(ada))).toMatchObject({ state: 'waiting' })
    },
  )

  describe('because the provider takes too long', () => {
    const silence: Reply = () => {}
    const tokensOf = async (company: string) =>
      withCompany(server.deps.db, company, (tx) =>
        tokensThisMonth(tx, { companyId: company, timeZone: 'Europe/Zurich' }),
      )
    const slowDown = (timeoutMs = 100) => {
      useProvider(server, { timeoutMs })
      provider.reply = silence
    }

    test('a budget for one receipt pays for one request, and the administrators are told', async () => {
      const { id, admin, ada } = await newCompany()
      await send(admin, 'PATCH', '', { monthlyTokenLimit: ONE_PAGE })
      slowDown()
      for (let count = 1; count <= 3; count++) {
        const receiptId = await upload(ada)
        for (let number = 1; number <= 4; number++) await run(ada, receiptId, { number, last: number === 4 })
        expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'company-budget' })
      }
      expect(provider.received).toHaveLength(1)
      expect(await tokensOf(id)).toBe(ONE_PAGE)
      expect(await noticesOf(id, 'reading-budget')).toEqual([
        { userId: admin.id, data: expect.objectContaining({ percent: '100' }) },
      ])
    })

    test('each request without an answer stays in the budget, beside what the last one used', async () => {
      const { id, ada } = await newCompany()
      const receiptId = await upload(ada)
      slowDown()
      for (const number of [1, 2]) {
        await expect(run(ada, receiptId, { number })).rejects.toThrow('The receipt could not be read')
        expect(await readingOf(receiptId)).toMatchObject({ state: 'waiting', reason: 'provider-down' })
        // The next request has its own reservation already.
        expect(await tokensOf(id)).toBe((number + 1) * ONE_PAGE)
      }
      provider.reply = reads()
      await run(ada, receiptId, { number: 3 })
      expect(await readingOf(receiptId)).toMatchObject({ state: 'done' })
      expect(await useOf(receiptId)).toMatchObject({ ...USED, unansweredTokens: 2 * ONE_PAGE })
      expect(await tokensOf(id)).toBe(2 * ONE_PAGE + 1_480)
      expect(provider.received).toHaveLength(3)
    })

    test('the last request without an answer stays in the budget too', async () => {
      const { id, ada } = await newCompany()
      const receiptId = await upload(ada)
      slowDown()
      for (const number of [1, 2, 3]) await expect(run(ada, receiptId, { number })).rejects.toThrow()
      await run(ada, receiptId, { number: 4, last: true })
      expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'provider-down' })
      expect(await tokensOf(id)).toBe(4 * ONE_PAGE)
      expect(provider.received).toHaveLength(4)
    })

    test('a fault that is not billed gives back its own reservation only', async () => {
      const { id, ada } = await newCompany()
      const receiptId = await upload(ada)
      slowDown()
      await expect(run(ada, receiptId)).rejects.toThrow()
      provider.reply = fails(500)
      await expect(run(ada, receiptId, { number: 2 })).rejects.toThrow()
      expect(await tokensOf(id)).toBe(2 * ONE_PAGE)
      await run(ada, receiptId, { number: 4, last: true })
      expect(await tokensOf(id)).toBe(ONE_PAGE)
    })

    test('a receipt that is deleted meanwhile reserves nothing for a next request', async () => {
      const { id, ada } = await newCompany()
      const receiptId = await upload(ada)
      const job = await jobOf(ada, receiptId)
      slowDown(1_000)
      provider.reply = () => void server.call('DELETE', `/api/receipts/${receiptId}`, ada)
      await runReading(server.deps, job, attempt())
      expect(await readingOf(receiptId)).toBeUndefined()
      expect(await tokensOf(id)).toBe(ONE_PAGE)
    })
  })

  test('a key that was replaced meanwhile is not stopped for the one before', async () => {
    const { id, admin, ada } = await newCompany()
    const receiptId = await upload(ada)
    provider.reply = (response) => {
      provider.reply = reads()
      void send(admin, 'PUT', '/key', { key: 'another-key-of-the-company-5678' }).then(() => fails(401)(response))
    }
    await run(ada, receiptId)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'key-refused' })
    expect(await settingsOf(id)).toMatchObject({ state: 'working', keyEnd: '5678' })
    expect(await noticesOf(id, 'reading-stopped')).toEqual([])
  })

  test('a key that is removed leaves nothing to wait for', async () => {
    const { admin, ada } = await newCompany()
    const receiptId = await upload(ada)
    await send(admin, 'DELETE', '/key')
    provider.received.length = 0
    await run(ada, receiptId)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'no-key' })
    expect(await useOf(receiptId)).toMatchObject({ inputTokens: 0, outputTokens: 0 })
    expect(provider.received).toEqual([])
  })

  test('a worker that dies after the call leaves its reservation, and the receipt is not read twice', async () => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    const asked = Promise.withResolvers<void>()
    replaceReader(() => {
      asked.resolve()
      return new Promise(() => {})
    })
    void run(ada, receiptId)
    await asked.promise
    useProvider(server)
    // The same run, delivered twice, is still at work.
    await run(ada, receiptId)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'running' })
    await run(ada, receiptId, { number: 2 })
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'interrupted' })
    expect(await useOf(receiptId)).toMatchObject({ reservedTokens: ONE_PAGE, inputTokens: null, outputTokens: null })
    expect(provider.received).toEqual([])
  })

  test('a run that is told to end leaves its reservation too', async () => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    const stopped = new AbortController()
    provider.reply = () => stopped.abort()
    await expect(run(ada, receiptId, { signal: stopped.signal })).rejects.toThrow('The receipt could not be read')
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'interrupted' })
    expect(await useOf(receiptId)).toMatchObject({ inputTokens: null })
  })

  test('pages that cannot be opened are tried again, and nothing is sent', async () => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    vi.spyOn(server.deps.files, 'get').mockRejectedValue(new Error('The disk is away'))
    await expect(run(ada, receiptId)).rejects.toThrow('The disk is away')
    expect(await readingOf(receiptId)).toMatchObject({ state: 'waiting' })
    await expect(run(ada, receiptId, { number: 4, last: true })).rejects.toThrow('The disk is away')
    expect(await readingOf(receiptId)).toMatchObject({ state: 'failed', reason: 'pages-missing' })
    expect(await useOf(receiptId)).toMatchObject({ inputTokens: 0, outputTokens: 0 })
    expect(provider.received).toEqual([])
  })
})

describe('an expense', () => {
  test('that does not name its reading is still held to it', async () => {
    const { ada } = await newCompany()
    const receiptId = await upload(ada)
    await run(ada, receiptId)
    const lunch = {
      id: randomUUID(),
      receiptId,
      merchant: 'Café du Port',
      spentOn: '2026-12-24',
      country: 'CH',
      currency: 'CHF',
      amount: 4750,
      lines: [{ vatRate: 810, gross: 4750, vat: 348 }],
    }
    const buy = (body: object) => server.call('POST', '/api/expenses', { ...ada, body })
    const row = await readingOf(receiptId)
    expect((await buy({ ...lunch, readingId: row?.id })).statusCode).toBe(400)
    const answer = (await buy(lunch)).json()
    expect(answer.findings).toContainEqual({
      kind: 'differs-from-reading',
      level: 'warn',
      detail: { fields: [{ field: 'amount', read: '46.50', sent: '47.50' }] },
      otherExpenseId: null,
      explanation: null,
    })
  })
})

describe('with the key of the installation', () => {
  test('a company neither sees nor enters one, and has a budget that only the operator sets', async () => {
    const lines: string[] = []
    const logStream = logInto(lines)
    const installation = 'the-key-of-the-installation-9999'
    const budget = ONE_PAGE + 1_480
    const env = { READING_API_KEY: installation, READING_TOKENS_PER_COMPANY: String(budget), LOG_LEVEL: 'trace' }
    const hosted = await startTestServer(database, { env, build: { logStream } })
    onTestFinished(() => hosted.stop())
    useProvider(hosted)
    const { id, admin, ada } = await newCompany({ key: false })

    const shown = await send(admin, 'GET', '', undefined, hosted)
    expect(shown.body).toMatchObject({ on: true, state: 'working', keyOf: 'installation', keyEnd: null })
    const held = refused(409, 'READING_KEY_OF_INSTALLATION')
    expect(await send(admin, 'PUT', '/key', { key: KEY }, hosted)).toEqual(held)
    expect(await send(admin, 'POST', '/test', undefined, hosted)).toEqual(held)
    expect(await send(admin, 'DELETE', '/key', undefined, hosted)).toEqual(held)

    // Nor what it set while it had a key of its own, which it paid for.
    expect(await send(admin, 'PATCH', '', { monthlyTokenLimit: 1_000_000_000, dailyPerPerson: 10_000 })).toMatchObject({
      status: 200,
    })
    expect(await send(admin, 'PATCH', '', { monthlyTokenLimit: 1_000_000_000 }, hosted)).toEqual(held)
    expect((await send(admin, 'GET', '', undefined, hosted)).body).toMatchObject({
      monthlyTokenLimit: budget,
      dailyPerPerson: 50,
    })
    const receiptId = await upload(ada, ['one'], hosted)
    await run(ada, receiptId, {}, hosted)
    expect(await readingOf(receiptId)).toMatchObject({ state: 'done' })
    expect(provider.received[0]?.headers).toMatchObject({ authorization: `Bearer ${installation}` })

    // Only the operator can do something about it, and the company goes on once that is done.
    provider.reply = fails(401)
    const refusedOne = await upload(ada, ['one'], hosted)
    await run(ada, refusedOne, {}, hosted)
    expect(await readingOf(refusedOne)).toMatchObject({ state: 'failed', reason: 'key-refused' })
    expect(await noticesOf(id, 'reading-stopped')).toEqual([])
    expect(lines.join('')).toContain('The provider refuses the key of the installation')
    expect(await readingOf(await upload(ada, ['one'], hosted))).toMatchObject({ state: 'waiting' })
    expect(await readingOf(await upload(ada, ['one'], hosted))).toMatchObject({ reason: 'company-budget' })
    expect(lines.join('') + JSON.stringify(shown)).not.toContain(installation)
  })
})

describe('the key is nowhere to be seen', () => {
  test('in an answer, a log, an event, a job or an error, whatever the provider says', {
    timeout: 60_000,
  }, async () => {
    const lines: string[] = []
    const logStream = logInto(lines)
    const working = await startTestServer(database, {
      background: true,
      env: { LOG_LEVEL: 'trace' },
      build: { logStream },
    })
    onTestFinished(() => working.stop())
    useProvider(working)
    const answers: unknown[] = []
    const replies: [Reply, string][] = [
      [reads(), 'done'],
      [fails(401), 'key-refused'],
      [fails(402), 'no-credit'],
      [fails(400), 'declined'],
      [fails(413), 'too-large'],
      [fails(429), 'busy'],
      [fails(500), 'provider-down'],
      [says('no'), 'unreadable-answer'],
      [reads({ is_receipt: false }), 'not-a-receipt'],
    ]
    for (const [reply, expected] of replies) {
      provider.reply = reads()
      const { id, admin, ada } = await newCompany()
      drawAs(['one'], working)
      provider.reply = reply
      const { id: receiptId } = await sendReceipt(working.call, ada, Buffer.from(`\xff\xd8\xff${id}`, 'latin1'))
      await expect
        .poll(async () => {
          const row = await readingOf(receiptId)
          return row?.reason ?? row?.state
        })
        .toBe(expected)
      answers.push((await working.call('GET', `/api/receipts/${receiptId}`, ada)).json())
      for (const [method, path] of [['GET'], ['POST', '/test'], ['PUT', '/key']] as const) {
        const body = path === '/key' ? { key: KEY } : undefined
        answers.push(await send(admin, method, path, body, working))
      }
    }
    const kept = []
    for (const table of ['app.audit_event', 'app.setting_change', 'app.notice', 'app.reading', 'pgboss.job']) {
      kept.push((await superDb.execute(sql`select * from ${sql.raw(table)}`)).rows)
    }
    const failed = await superDb.execute(
      sql`select output from pgboss.job where name = 'reading.run' and state = 'retry'`,
    )
    // Those of the two reasons that are tried again, beside what the tests before left behind.
    expect(failed.rows.length).toBeGreaterThanOrEqual(2)
    expect(lines.join('')).toContain('A job failed')
    const everything = JSON.stringify([answers, lines, kept, await queuedEmails(superDb, 'reading-key-changed')])
    expect(everything).not.toContain(KEY)
    expect(everything).not.toContain(Buffer.from(KEY).toString('base64').slice(0, 20))
  })
})
