import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, notice, personSettings, report, reportStep } from '../src/db/expense-schema.ts'
import type { EmailMessage, EmailTemplate } from '../src/jobs/email.ts'
import { en } from '../src/jobs/templates/en.ts'
import { queuedEmails } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type ReportCompany, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Every test has a company of its own. */
let acme: ReportCompany

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await superDb.execute(sql`delete from auth.outbox`)
  acme = await reportCompany(superDb, server.call)
})

async function emails(): Promise<EmailMessage[]> {
  const templates = Object.keys(en) as EmailTemplate[]
  return (await Promise.all(templates.map((template) => queuedEmails(superDb, template)))).flat()
}
const toldIn = async () =>
  (await emails()).map(({ to, template }) => [to.split('-')[0]?.toLowerCase(), template]).sort()
const noticesOf = (userId: string) =>
  superDb.$count(notice, and(eq(notice.companyId, acme.id), eq(notice.userId, userId)))

const sendAlone = async (ids: string[]) => {
  const rows = await superDb.select({ id: expense.id, version: expense.version }).from(expense)
  const expenses = rows.filter(({ id }) => ids.includes(id))
  return answerOf(acme.olga.call('POST', '/expenses/submit', { expenses, explanations: [] }))
}
const several = async (count: number) => {
  const ids: string[] = []
  // Other amounts, so that none is a duplicate.
  for (let index = 0; index < count; index++) ids.push(await acme.expense({ amount: 1_000 + index }))
  return ids
}
/** Sends a report or takes it back, as it is now. */
const move = async (id: string, action: 'submit' | 'withdraw') => {
  const [row] = await superDb.select({ version: report.version }).from(report).where(eq(report.id, id))
  const body = { version: row?.version, ...(action === 'submit' && { explanations: [] }) }
  return answerOf(acme.olga.call('POST', `/reports/${id}/${action}`, body))
}
const newReport = async () => {
  const id = crypto.randomUUID()
  await acme.olga.call('POST', '/reports', { id, title: 'Lyon', expenseIds: [await acme.expense()] })
  return id
}

describe('expenses that are sent together', () => {
  test('are told by one email to each approver, which says how many', async () => {
    const answer = await sendAlone(await several(12))
    expect(answer.body.results.map(({ code }: { code: string | null }) => code)).toEqual(Array(12).fill(null))
    const [email, ...others] = await emails()
    expect(others).toEqual([])
    expect(email).toMatchObject({
      to: expect.stringMatching(/^marc/i),
      template: 'expenses-submitted',
      data: { actorName: 'Olga', count: '12', link: `https://reimbear.example/approvals?company=${acme.id}` },
    })
    // Each still has its notice, which leads to it.
    expect(await noticesOf(acme.marc.id)).toBe(12)
  })

  test('are told by the usual email when only one of them was sent', async () => {
    const [whole = '', part = ''] = [await acme.expense(), await acme.expense({ merchant: null })]
    expect((await sendAlone([whole, part])).status).toBe(200)
    expect(await toldIn()).toEqual([['marc', 'report-submitted-single']])
  })

  test('are told by one email to each administrator when nobody can approve them', async () => {
    await superDb.execute(sql`update auth.membership set roles = '{employee}'
      where company_id = ${acme.id} and user_id in (${acme.marc.id}, ${acme.nina.id})`)
    expect((await sendAlone(await several(5))).status).toBe(200)
    expect(await toldIn()).toEqual([['adam', 'nobody-can-approve-expenses']])
    const [email] = await emails()
    expect(email?.data).toMatchObject({ count: '5', actorName: 'Olga' })
    expect(email?.data.link).toContain('/settings/people')
  })
})

describe('a report that its owner took back', () => {
  test('is not told by email again when it is sent again within an hour, and the app says it', async () => {
    const id = await newReport()
    for (let round = 0; round < 3; round++) {
      expect((await move(id, 'submit')).status).toBe(200)
      expect((await move(id, 'withdraw')).status).toBe(200)
    }
    expect(await toldIn()).toEqual([['marc', 'report-submitted']])
    expect(await noticesOf(acme.marc.id)).toBe(3)
    // An hour later, it is news.
    await superDb.execute(sql`
      update app.report_step set at = at - interval '61 minutes' where company_id = ${acme.id} and report_id = ${id}`)
    await move(id, 'submit')
    expect(await toldIn()).toEqual(Array(2).fill(['marc', 'report-submitted']))
  })

  test('is told by email to whoever was not told before, and after it was sent back', async () => {
    const id = await newReport()
    await move(id, 'submit')
    await move(id, 'withdraw')
    await superDb.update(personSettings).set({ managerId: acme.nina.id }).where(eq(personSettings.userId, acme.olga.id))
    await move(id, 'submit')
    expect(await toldIn()).toEqual([
      ['marc', 'report-submitted'],
      ['nina', 'report-submitted'],
    ])
    const [row] = await superDb.select({ version: report.version }).from(report).where(eq(report.id, id))
    const correction = { version: row?.version, reason: 'Which client?' }
    expect((await acme.nina.call('POST', `/approvals/${id}/ask-correction`, correction)).statusCode).toBe(200)
    await move(id, 'submit')
    expect((await toldIn()).filter(([who]) => who === 'nina')).toHaveLength(2)
    expect(await superDb.$count(reportStep, eq(reportStep.reportId, id))).toBe(6)
  })

  test('counts for an expense that is sent on its own too', async () => {
    const ids = await several(3)
    const { body } = await sendAlone(ids)
    for (const { reportId } of body.results) expect((await move(reportId, 'withdraw')).status).toBe(200)
    await sendAlone([...ids, await acme.expense({ amount: 99 })])
    expect(await toldIn()).toEqual([
      ['marc', 'expenses-submitted'],
      ['marc', 'report-submitted-single'],
    ])
  })
})

test('a person sends and takes back at most sixty times an hour, however many expenses each time', async () => {
  const id = await newReport()
  expect((await sendAlone(await several(20))).status).toBe(200)
  for (let time = 1; time < 60; time++) {
    expect((await move(id, time % 2 === 1 ? 'submit' : 'withdraw')).status).toBe(200)
  }
  const refused = { status: 429, body: { code: 'RATE_LIMITED', retryAfter: expect.any(Number) } }
  expect(await move(id, 'withdraw')).toEqual(refused)
  expect(await move(id, 'submit')).toEqual(refused)
  expect(await sendAlone([await acme.expense()])).toEqual(refused)
})
