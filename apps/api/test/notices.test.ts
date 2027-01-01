import { randomUUID } from 'node:crypto'
import { type AnyCountry, type Country, can, type Permission, type Role } from '@reimbear/core'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { EXPENSE_NEEDS, EXPENSE_PATHS } from '../../web/src/app/expense-paths.ts'
import { paymentBatch } from '../src/db/accounting-schema.ts'
import { authUser } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import {
  notice,
  noticePreference,
  report,
  reportComment,
  reportStep,
  reportSubmission,
} from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import type { EmailMessage, EmailTemplate, Locale } from '../src/jobs/email.ts'
import { renderEmail } from '../src/jobs/render.ts'
import { de } from '../src/jobs/templates/de.ts'
import { en } from '../src/jobs/templates/en.ts'
import { fr } from '../src/jobs/templates/fr.ts'
import { it } from '../src/jobs/templates/it.ts'
import { NOTICE_KINDS, pageOf } from '../src/notices/kinds.ts'
import { type NoticeKind, notify } from '../src/notices/notify.ts'
import { seedBankAccount, writeBatch } from './support/accounting.ts'
import { seedApproval, seedReport, seedSubmission } from './support/expenses.ts'
import { queuedEmails, seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

type Notice = Parameters<typeof notify>[2]
type Person = Awaited<ReturnType<typeof seedPerson>>

const IBAN = 'CH7280005000088877766'
const MERCHANT = 'Café du Port'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: string
let bravo: string
let ada: Person
let ben: Person
let gone: Person
let stranger: Person
/** A report of Ben for CHF 46.50, which came back once and was reversed later. */
let reportId: string
let batchId: string

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  acme = (await seedCompany(superDb, { name: 'Acme' })).id
  bravo = (await seedCompany(superDb, { name: 'Bravo' })).id
  ada = await seedPerson(superDb, { email: 'ada@acme.test', name: 'Ada', secondFactor: true })
  ben = await seedPerson(superDb, { email: 'ben@acme.test', name: 'Ben', secondFactor: true })
  gone = await seedPerson(superDb, { email: 'gone@acme.test', name: 'Gus' })
  stranger = await seedPerson(superDb, { email: 'zoe@bravo.test', name: 'Zoe' })
  await seedMember(superDb, acme, ada.id, ['manager', 'accountant', 'admin'])
  await seedMember(superDb, acme, ben.id, ['employee'])
  await seedMember(superDb, acme, gone.id, ['employee'], { removed: true })
  await seedMember(superDb, bravo, ben.id, ['employee'])
  await seedMember(superDb, bravo, stranger.id, ['employee'])
  server = await startTestServer(database)

  const seeded = await seedReport(superDb, acme, ben.id, { state: 'reviewed', expenses: [{ merchant: MERCHANT }] })
  reportId = seeded.id
  const step = { companyId: acme, reportId, round: 1, actorId: ada.id }
  const at = (day: number) => new Date(Date.UTC(2026, 10, day))
  await superDb.insert(reportStep).values([
    { ...step, action: 'refuse', fromState: 'submitted', toState: 'draft', reason: 'The first reason', at: at(2) },
    {
      ...step,
      action: 'return',
      fromState: 'approved',
      toState: 'draft',
      reason: 'One receipt is unreadable',
      at: at(3),
    },
    { ...step, action: 'reverse', fromState: 'reviewed', toState: 'reviewed', reason: 'Booked twice', at: at(4) },
  ])
  await superDb.insert(reportComment).values({ companyId: acme, reportId, authorId: ada.id, body: `Pay to ${IBAN}?` })

  await seedBankAccount(superDb, acme, ben.id)
  const accountId = await seedBankAccount(superDb, acme, null)
  batchId = (await superDb.transaction((tx) => writeBatch(tx, acme, { accountId, createdBy: ada.id, payments: [] }))).id
  const inBatch = eq(paymentBatch.id, batchId)
  await superDb.update(paymentBatch).set({ firstDownloadedAt: new Date(), downloadedBy: ada.id }).where(inBatch)
  await superDb
    .update(paymentBatch)
    .set({
      state: 'cancelled',
      closedBy: ada.id,
      closedAt: new Date(),
      cancelReason: 'Wrong day',
      notExecutedConfirmed: true,
    })
    .where(inBatch)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await superDb.delete(notice)
  await superDb.delete(noticePreference)
  await superDb.execute(sql`delete from auth.outbox`)
})

const inAcme = <T>(fn: (tx: Tx) => Promise<T>) => withCompany(server.deps.db, acme, fn)
const tell = (input: Omit<Notice, 'companyId'>) =>
  inAcme((tx) => notify(tx, server.deps, { companyId: acme, ...input }))
const noticesOf = (userId: string) =>
  superDb.select({ kind: notice.kind, companyId: notice.companyId }).from(notice).where(eq(notice.userId, userId))
const choose = (kind: NoticeKind, email: boolean, person = ben) =>
  superDb.insert(noticePreference).values({ companyId: acme, userId: person.id, kind, email })

async function emails(): Promise<EmailMessage[]> {
  const templates = Object.keys(en) as EmailTemplate[]
  return (await Promise.all(templates.map((template) => queuedEmails(superDb, template)))).flat()
}

const ALL_ROLES: Role[] = ['employee', 'manager', 'accountant', 'admin']

/** What opens each page of the web app that has a fixed address: any one of the permissions, or nothing at all. */
const OPENED_BY = new Map<string, readonly Permission[]>([
  ...(Object.keys(EXPENSE_PATHS) as (keyof typeof EXPENSE_PATHS)[]).map(
    (name) => [EXPENSE_PATHS[name], EXPENSE_NEEDS[name]] as const,
  ),
  ['/account', []],
  ['/activity', ['audit.read']],
])

const REPORT_PAGE = (id: string) => `/reports/${id}`

/** What is told to Ben by Ada, unless said. `holds` is what the email says beside its link. */
const TABLE: {
  kind: NoticeKind
  email: 'yes' | 'no' | 'always'
  subject: string
  holds: string[]
  page: (id: string) => string
  with?: () => Partial<Notice>
}[] = [
  {
    kind: 'report-submitted',
    email: 'yes',
    subject: 'A report is waiting for your approval',
    holds: ['Ben', 'Report 1', 'CHF 46.50'],
    page: REPORT_PAGE,
  },
  {
    kind: 'approval-waiting',
    email: 'yes',
    subject: 'A report is still waiting for your approval',
    holds: ['Ben', 'Report 1', 'CHF 46.50'],
    page: REPORT_PAGE,
    with: () => ({ actorId: null }),
  },
  {
    kind: 'nobody-can-approve',
    email: 'always',
    subject: 'Nobody can approve a report',
    holds: ['Ben'],
    page: () => '/settings/people',
  },
  {
    kind: 'report-approved',
    email: 'yes',
    subject: 'Your report was approved',
    holds: ['Ada', 'Report 1', 'CHF 46.50'],
    page: REPORT_PAGE,
  },
  {
    kind: 'report-returned',
    email: 'yes',
    subject: 'Your report came back to you',
    holds: ['Ada', 'Report 1', 'CHF 46.50', 'One receipt is unreadable'],
    page: REPORT_PAGE,
  },
  {
    kind: 'report-to-review',
    email: 'no',
    subject: 'A report is ready for review',
    holds: ['Ben', 'Report 1', 'CHF 46.50'],
    page: REPORT_PAGE,
  },
  {
    kind: 'report-corrected',
    email: 'no',
    subject: 'Accounting changed something in your report',
    holds: ['Report 1', 'CHF 46.50'],
    page: REPORT_PAGE,
  },
  {
    kind: 'report-reversed',
    email: 'yes',
    subject: 'Your report was reversed',
    holds: ['Ada', 'Report 1', 'CHF 46.50', 'Booked twice'],
    page: REPORT_PAGE,
  },
  {
    kind: 'report-reimbursed',
    email: 'yes',
    subject: 'Your expenses were reimbursed',
    holds: ['Report 1', 'CHF 46.50'],
    page: REPORT_PAGE,
  },
  {
    kind: 'comment-added',
    email: 'yes',
    subject: 'New comment on a report',
    holds: ['Ada', 'Report 1'],
    page: REPORT_PAGE,
  },
  {
    kind: 'expense-waiting',
    email: 'yes',
    subject: 'Some of your expenses are in no report',
    holds: ['30 days'],
    page: () => '/',
    with: () => ({ actorId: null }),
  },
  {
    kind: 'bank-account-to-confirm',
    email: 'no',
    subject: 'A bank account is waiting to be confirmed',
    holds: ['Ada'],
    // Ben prepares no payments.
    page: () => '/settings/people',
  },
  {
    kind: 'bank-account-entered',
    email: 'always',
    subject: 'A bank account was entered',
    holds: ['Ben'],
    page: () => '/account',
    with: () => ({ actorId: ben.id, includeActor: true }),
  },
  {
    kind: 'bank-account-changed',
    email: 'always',
    subject: 'Your bank account was changed',
    holds: ['Ada'],
    page: () => '/account',
  },
  {
    kind: 'bank-account-refused',
    email: 'always',
    subject: 'Your bank account was refused',
    holds: ['Ada'],
    page: () => '/account',
  },
  {
    kind: 'batch-cancelled',
    email: 'always',
    subject: 'A payment was cancelled',
    holds: ['Ada', 'payment 1', 'Wrong day'],
    page: () => '/',
    with: () => ({ data: { batchId } }),
  },
  {
    kind: 'approval-rules-changed',
    email: 'always',
    subject: 'The approval rules were changed',
    holds: ['Ada'],
    page: () => '/settings/accounting',
  },
  {
    kind: 'mileage-rate-changed',
    email: 'yes',
    subject: 'A mileage rate was changed',
    holds: ['Ada'],
    page: () => '/settings/mileage',
  },
  {
    kind: 'reading-key-changed',
    email: 'always',
    subject: 'The key for reading receipts was changed',
    holds: ['Ada'],
    page: () => '/settings/reading',
  },
  {
    kind: 'reading-budget',
    email: 'yes',
    subject: 'The budget for reading receipts has reached 80%',
    holds: ['80%'],
    page: () => '/settings/reading',
    with: () => ({ actorId: null, data: { percent: '80' } }),
  },
  {
    kind: 'reading-stopped',
    email: 'always',
    subject: 'Receipts are no longer read',
    holds: [],
    page: () => '/settings/reading',
    with: () => ({ actorId: null }),
  },
  {
    kind: 'maps-key-changed',
    email: 'always',
    subject: 'The key for measuring distances was changed',
    holds: ['Ada'],
    page: () => '/settings/mileage',
  },
  {
    kind: 'maps-stopped',
    email: 'always',
    subject: 'Distances are no longer measured',
    holds: [],
    page: () => '/settings/mileage',
    with: () => ({ actorId: null }),
  },
]

test('the table names every kind, and each has its texts in four languages', () => {
  const kinds = TABLE.map(({ kind }) => kind).sort()
  expect(kinds).toEqual(Object.keys(NOTICE_KINDS).sort())
  for (const templates of [en, fr, de, it]) {
    expect(kinds.filter((kind) => !templates[kind]?.subject || !templates[kind].text)).toEqual([])
  }
})

/** The roles that receive each kind, each of them alone, with what the notice holds. */
const RECEIVERS: Record<NoticeKind, { roles: Role[]; data?: Record<string, string> }[]> = {
  'report-submitted': [{ roles: ['manager'] }],
  'approval-waiting': [{ roles: ['manager'] }],
  'nobody-can-approve': [{ roles: ['admin'] }],
  'report-approved': [{ roles: ALL_ROLES }],
  'report-returned': [{ roles: ALL_ROLES }],
  'report-to-review': [{ roles: ['accountant'] }],
  'report-corrected': [{ roles: ALL_ROLES }],
  'report-reversed': [{ roles: ALL_ROLES }],
  'report-reimbursed': [{ roles: ALL_ROLES }, { roles: ALL_ROLES, data: { numbers: '1, 2' } }],
  'comment-added': [{ roles: ALL_ROLES }],
  'expense-waiting': [{ roles: ALL_ROLES }],
  'bank-account-to-confirm': [
    { roles: ['accountant', 'admin'] },
    { roles: ['accountant', 'admin'], data: { company: 'true' } },
  ],
  'bank-account-entered': [{ roles: ALL_ROLES }, { roles: ['accountant', 'admin'], data: { company: 'true' } }],
  'bank-account-changed': [{ roles: ALL_ROLES }],
  // Whoever entered the account of the company can have lost that right before it is refused.
  'bank-account-refused': [{ roles: ALL_ROLES }, { roles: ALL_ROLES, data: { company: 'true' } }],
  'batch-cancelled': [{ roles: ['accountant', 'admin'] }],
  'approval-rules-changed': [{ roles: ['accountant', 'admin'] }],
  'mileage-rate-changed': [{ roles: ['manager', 'accountant', 'admin'] }],
  'reading-key-changed': [{ roles: ['admin'] }],
  'reading-budget': [{ roles: ['admin'] }],
  'reading-stopped': [{ roles: ['admin'] }],
  'maps-key-changed': [{ roles: ['admin'] }],
  'maps-stopped': [{ roles: ['admin'] }],
}

test.each(Object.entries(RECEIVERS) as [NoticeKind, (typeof RECEIVERS)[NoticeKind]][])(
  '%s leads each role that receives it to a page that is open to them',
  (kind, receivers) => {
    for (const { roles, data = {} } of receivers) {
      for (const role of roles) {
        const [path = ''] = pageOf(kind, data, [role]).split('#')
        const needs = path === 'report' ? EXPENSE_NEEDS.report : OPENED_BY.get(path)
        if (!needs) throw new Error(`The web app has no page at ${path}`)
        const isOpen = needs.length === 0 || needs.some((permission) => can([role], permission))
        expect(isOpen, `${path} for the role ${role}`).toBe(true)
      }
    }
  },
)

test('an administrator is led to where they confirm an account, or read who cancelled a payment', async () => {
  const max = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name: 'Max', secondFactor: true })
  await seedMember(superDb, acme, max.id, ['admin'])
  await choose('bank-account-to-confirm', true, max)
  await choose('bank-account-to-confirm', true, ada)
  const to = [ada.id, max.id]
  await tell({ kind: 'bank-account-to-confirm', to, actorId: ben.id })
  await tell({ kind: 'batch-cancelled', to, actorId: ben.id, data: { batchId } })
  const links = (await emails()).map((message) => [message.template, message.to, message.data.link])
  const at = (page: string, part = '') => `https://reimbear.example${page}?company=${acme}${part}`
  expect(links.sort()).toEqual(
    [
      ['bank-account-to-confirm', ada.email, at('/payments')],
      ['bank-account-to-confirm', max.email, at('/settings/people', '#accounts')],
      ['batch-cancelled', ada.email, at('/payments')],
      ['batch-cancelled', max.email, at('/activity')],
    ].sort(),
  )
})

test('an email about the account of the company or of a colleague does not lead to one’s own account', async () => {
  const entered = (data: Record<string, string>, role: Role) => pageOf('bank-account-entered', data, [role])
  expect(entered({}, 'employee')).toBe('/account')
  expect(entered({ company: 'true' }, 'accountant')).toBe('/payments')
  expect(entered({ replaces: 'true' }, 'admin')).toBe('/activity')
  expect(entered({ company: 'true', replaces: 'true' }, 'admin')).toBe('/activity')
})

test('an email about a new second approval leads to where each reads it', () => {
  expect(pageOf('approval-rules-changed', {}, ['admin'])).toBe('/settings/people')
  expect(pageOf('approval-rules-changed', {}, ['accountant'])).toBe('/settings/accounting')
})

describe.each(TABLE)('$kind', ({ kind, email, subject, holds, page, ...row }) => {
  const aboutReport = page === REPORT_PAGE || kind === 'nobody-can-approve'
  const send = () =>
    tell({ kind, to: [ben.id], actorId: ada.id, ...(aboutReport ? { reportId } : {}), ...row.with?.() })

  test('is written in the app, and sent as an email as the table says', async () => {
    await send()
    expect(await noticesOf(ben.id)).toEqual([{ kind, companyId: acme }])
    expect((await emails()).map((message) => message.template)).toEqual(email === 'no' ? [] : [kind])
  })

  test('says what happened, with a link, and names no merchant and no IBAN', async () => {
    if (email === 'no') await choose(kind, true)
    await send()
    const [message] = await emails()
    if (!message) throw new Error('No email was queued')
    expect(message).toMatchObject({ to: ben.email, locale: 'en', companyId: acme })
    const { subject: shown, text, html } = renderEmail(message)
    expect(shown).toBe(subject)
    for (const part of holds) expect(text).toContain(part)
    expect(text).toContain(`\n\nhttps://reimbear.example${page(reportId)}?company=${acme}`)
    const everything = JSON.stringify(message) + shown + text + html
    for (const secret of [IBAN, MERCHANT]) expect(everything).not.toContain(secret)
  })

  test(email === 'always' ? 'is sent to whoever switched it off' : 'is sent as each person chose', async () => {
    await choose(kind, email === 'no')
    await send()
    expect(await noticesOf(ben.id)).toHaveLength(1)
    expect(await emails()).toHaveLength(email === 'yes' ? 0 : 1)
  })
})

test('a notice, its email and the change are written together or not at all', async () => {
  const change = (fails: boolean) =>
    inAcme(async (tx) => {
      await tx.insert(reportComment).values({ companyId: acme, reportId, authorId: ada.id, body: 'together' })
      await notify(tx, server.deps, { companyId: acme, kind: 'comment-added', to: [ben.id], actorId: ada.id, reportId })
      if (fails) throw new Error('the change is refused')
    })
  const written = async () => [
    (await superDb.select().from(reportComment).where(eq(reportComment.body, 'together'))).length,
    (await noticesOf(ben.id)).length,
    (await emails()).length,
  ]
  await expect(change(true)).rejects.toThrow('the change is refused')
  expect(await written()).toEqual([0, 0, 0])
  await change(false)
  expect(await written()).toEqual([1, 1, 1])
})

describe('who is told', () => {
  test('nobody twice, not whoever acted, nobody who left and nobody of another company', async () => {
    const to = [ben.id, ada.id, ben.id, gone.id, stranger.id]
    await tell({ kind: 'comment-added', to, actorId: ada.id, reportId })
    expect((await superDb.select().from(notice)).map(({ userId }) => userId)).toEqual([ben.id])
    expect((await emails()).map((message) => message.to)).toEqual([ben.email])
  })

  test('whoever acted, where the table says so', async () => {
    await tell({ kind: 'bank-account-entered', to: [ben.id, ada.id], actorId: ben.id, includeActor: true })
    expect((await emails()).map((message) => message.to).sort()).toEqual([ada.email, ben.email])
  })

  test.each<{ country: Country; amounts: [adaInEnglish: string, benInFrench: string] }>([
    { country: 'CH', amounts: ['CHF 12’842.50', '12’842.50 CHF'] },
    { country: 'FR', amounts: ['CHF 12,842.50', '12 842,50 CHF'] },
    { country: 'LU', amounts: ['CHF 12,842.50', '12.842,50 CHF'] },
  ])('each in their language, with the amount as a company of $country writes it', async ({ country, amounts }) => {
    const settings = eq(companySettings.companyId, acme)
    const inFrench = eq(authUser.id, ben.id)
    await superDb.update(companySettings).set({ country }).where(settings)
    await superDb.update(authUser).set({ locale: 'fr' }).where(inFrench)
    const data = { numbers: '1', amount: '1284250', currency: 'CHF' }
    await tell({ kind: 'report-reimbursed', to: [ada.id, ben.id], actorId: null, data })
    await superDb.update(authUser).set({ locale: 'en' }).where(inFrench)
    await superDb.update(companySettings).set({ country: 'CH' }).where(settings)
    const shown = Object.fromEntries((await emails()).map((message) => [message.to, renderEmail(message)]))
    // Runtimes do not agree on which spaces they write.
    const texts = [ada, ben].map(({ email }) => shown[email]?.text.replace(/[\u00a0\u202f]/g, ' '))
    expect(texts).toEqual(amounts.map((amount) => expect.stringContaining(amount)))
    expect(shown[ben.email]?.html).toContain('<html lang="fr">')
  })

  test.each<[AnyCountry, string, string]>([
    ['CH', 'a category, a project or the VAT.', 'eine Kategorie, ein Projekt oder die MWST.'],
    ['KE', 'a category, a project or the tax.', 'eine Kategorie, ein Projekt oder die Steuer.'],
  ])('what accounting changed, with the name that the tax has in %s', async (country, inEnglish, inGerman) => {
    const settings = eq(companySettings.companyId, acme)
    const inBen = eq(authUser.id, ben.id)
    await superDb.update(companySettings).set({ country, timeZone: 'Africa/Nairobi' }).where(settings)
    await superDb.update(authUser).set({ locale: 'de' }).where(inBen)
    for (const person of [ada, ben]) await choose('report-corrected', true, person)
    await tell({ kind: 'report-corrected', to: [ada.id, ben.id], actorId: null, reportId })
    await superDb.update(authUser).set({ locale: 'en' }).where(inBen)
    await superDb.update(companySettings).set({ country: 'CH', timeZone: null }).where(settings)
    const shown = Object.fromEntries((await emails()).map((message) => [message.to, renderEmail(message).text]))
    expect(shown).toEqual({
      [ada.email]: expect.stringContaining(inEnglish),
      [ben.email]: expect.stringContaining(inGerman),
    })
  })

  test('a choice counts for its person, its kind and its company alone', async () => {
    await choose('report-approved', false)
    await choose('comment-added', false, ada)
    await superDb
      .insert(noticePreference)
      .values({ companyId: bravo, userId: ben.id, kind: 'comment-added', email: false })
    await tell({ kind: 'comment-added', to: [ben.id], actorId: ada.id, reportId })
    expect(await emails()).toHaveLength(1)
  })
})

test('whoever approved what accounting returns reads that it went back to its owner, and not to them', async () => {
  const eve = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name: 'Eve' })
  await seedMember(superDb, acme, eve.id, ['manager'])
  await tell({ kind: 'report-returned', to: [eve.id], actorId: ada.id, reportId, data: { approved: 'true' } })
  const [message, ...others] = await emails()
  if (!message) throw new Error('No email was queued')
  expect(others).toEqual([])
  const { subject, text } = renderEmail(message)
  expect(subject).toBe('Something you approved was sent back')
  expect(text).toContain('Ada sent “Report 1” of Ben, for CHF 46.50, back to its owner, after you had approved it.')
  expect(text).toContain('One receipt is unreadable')
  expect(text).toContain(`\n\nhttps://reimbear.example/reports/${reportId}?company=${acme}`)
  expect(text).not.toMatch(/your report|Correct/)
  // It is the same kind of notice, with the same choice.
  await superDb.execute(sql`delete from auth.outbox`)
  await choose('report-returned', false, eve)
  await tell({ kind: 'report-returned', to: [eve.id], actorId: ada.id, reportId, data: { approved: 'true' } })
  expect(await emails()).toEqual([])
})

test('an account to confirm leads each reader to a page that is open to them', async () => {
  const people = { accountant: ['accountant'], administrator: ['admin'], both: ['accountant', 'admin'] } as const
  const pages: Record<string, string> = {}
  for (const [name, roles] of Object.entries(people)) {
    const person = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name })
    await seedMember(superDb, acme, person.id, [...roles])
    await choose('bank-account-to-confirm', true, person)
    await tell({ kind: 'bank-account-to-confirm', to: [person.id], actorId: ben.id })
    const [message] = (await emails()).filter(({ to }) => to === person.email)
    pages[name] = message?.data.link ?? 'none'
  }
  const at = (page: string) => `https://reimbear.example${page}?company=${acme}`
  // The payments are closed to an administrator, who confirms where the teams are.
  expect(pages).toEqual({
    accountant: at('/payments'),
    administrator: `${at('/settings/people')}#accounts`,
    both: at('/payments'),
  })
})

test('a notice whose email could not be written is refused, with what is missing', async () => {
  const refused = async (input: Partial<Notice>, missing: string) =>
    expect(tell({ kind: 'report-approved', to: [ben.id], actorId: ada.id, reportId, ...input })).rejects.toThrow(
      `needs ${missing}`,
    )
  await refused({ reportId: randomUUID() }, 'title')
  await refused({ actorId: null }, 'actorName')
  await refused({ kind: 'reading-budget' }, 'percent')
  expect(await noticesOf(ben.id)).toEqual([])
})

describe('a comment on one expense of a report', () => {
  const comment = (expenseId: string) =>
    tell({ kind: 'comment-added', to: [ben.id], actorId: ada.id, reportId, data: { expenseId } })

  test('is told with the id of the expense, and by an email that says so without its merchant', async () => {
    const expenseId = randomUUID()
    await comment(expenseId)
    const [written] = await superDb.select().from(notice)
    expect(written).toMatchObject({ kind: 'comment-added', reportId, data: { expenseId } })
    const [message, ...others] = await emails()
    if (!message) throw new Error('No email was queued')
    expect(others).toEqual([])
    const { subject, text } = renderEmail(message)
    expect(subject).toBe('New comment on an expense')
    expect(text).toContain('Ada commented on one expense of the report “Report 1”')
    expect(text).toContain(`\n\nhttps://reimbear.example/reports/${reportId}?company=${acme}`)
    expect(JSON.stringify(message) + text).not.toContain(MERCHANT)
  })

  test('follows the choice that the person made for comments', async () => {
    await choose('comment-added', false)
    await comment(randomUUID())
    expect(await noticesOf(ben.id)).toHaveLength(1)
    expect(await emails()).toEqual([])
  })
})

describe('an expense that was sent on its own', () => {
  const TITLE = 'Geneva – Lausanne'
  let expenseReport: string
  beforeAll(async () => {
    const seeded = await seedReport(superDb, acme, ben.id, {
      state: 'reviewed',
      expenses: [{ kind: 'mileage', merchant: null, tripMetres: 62_000 }],
      single: { title: TITLE },
    })
    expenseReport = seeded.id
    const step = { companyId: acme, reportId: expenseReport, round: 1, actorId: ada.id, reason: 'Which client?' }
    await superDb.insert(reportStep).values([
      { ...step, action: 'return', fromState: 'approved', toState: 'draft' },
      { ...step, action: 'reverse', fromState: 'reviewed', toState: 'reviewed' },
    ])
  })

  const aboutReports = TABLE.filter(({ kind, page }) => page === REPORT_PAGE || kind === 'nobody-can-approve')

  test.each(aboutReports)('$kind calls it an expense, by its trip', async ({ kind, ...row }) => {
    await choose(kind, true)
    // Whoever sends the notice does not have to say what it is about.
    await tell({ kind, to: [ben.id], actorId: ada.id, ...row.with?.(), reportId: expenseReport })
    expect(await superDb.select({ kind: notice.kind, data: notice.data }).from(notice)).toEqual([
      { kind, data: { single: 'true' } },
    ])
    const [message] = await emails()
    if (!message) throw new Error('No email was queued')
    const { subject, text } = renderEmail(message)
    expect(subject).toMatch(/expense/)
    expect(`${subject}\n${text}`.replace(/https:\S+/, '')).not.toMatch(/report/i)
    if (kind !== 'nobody-can-approve') expect(text).toContain(`expense “${TITLE}”`)
  })

  test('keeps those words for a comment, which is about the expense', async () => {
    await tell({
      kind: 'comment-added',
      to: [ben.id],
      actorId: ada.id,
      reportId: expenseReport,
      data: { expenseId: randomUUID() },
    })
    const [message] = await emails()
    expect(message?.template).toBe('comment-added-single')
  })
})

test('nobody is told that a reversal was reimbursed', async () => {
  const { id: original } = await seedReport(superDb, acme, ben.id, { state: 'reviewed', expenses: [{}] })
  const reversal = randomUUID()
  const { cookie } = await seedSession(superDb, ada.id, 'password+totp')
  const body = { id: reversal, reason: 'Entered twice' }
  const answer = await server.call('POST', `/api/review/${original}/reverse`, { cookie, company: acme, body })
  expect(answer.statusCode).toBe(201)
  await superDb.delete(notice)
  await superDb.execute(sql`delete from auth.outbox`)
  await tell({ kind: 'report-reimbursed', to: [ben.id], actorId: ada.id, reportId: reversal })
  expect([await noticesOf(ben.id), await emails()]).toEqual([[], []])
})

describe('the title of a draft', () => {
  const titles = async () =>
    Object.fromEntries((await emails()).map((message) => [message.to, message.data.title ?? 'none']))
  const rename = (id: string, title: string) => superDb.update(report).set({ title }).where(eq(report.id, id))

  test('is told to its owner alone, and to the others as it was in the round that they decided on', async () => {
    const eve = await seedPerson(superDb, { email: 'eve@acme.test', name: 'Eve' })
    await seedMember(superDb, acme, eve.id, ['manager'])
    const { id } = await seedReport(superDb, acme, ben.id, { state: 'submitted', expenses: [{}] })
    const about = { companyId: acme, reportId: id }
    const sentAs = (round: number, title: string) =>
      superDb
        .update(reportSubmission)
        .set({ content: { title, expenses: [] } })
        .where(sql`${reportSubmission.reportId} = ${id} and ${reportSubmission.round} = ${round}`)
    const sendBack = async (round: number, actorId: string) => {
      await seedApproval(superDb, { ...about, round, level: 1, actorId, decision: 'correction', reason: 'Unclear' })
      await superDb
        .update(report)
        .set({ state: 'draft', round: round + 1 })
        .where(eq(report.id, id))
    }
    await sentAs(1, 'The first title')
    await sendBack(1, ada.id)
    await superDb.transaction((tx) => seedSubmission(tx, { ...about, round: 2, total: 4650 }))
    await sentAs(2, 'The second title')
    await superDb.update(report).set({ state: 'submitted' }).where(eq(report.id, id))
    await sendBack(2, eve.id)
    await rename(id, 'The new title')

    await tell({ kind: 'comment-added', to: [ada.id, eve.id], actorId: ben.id, reportId: id })
    expect(await titles()).toEqual({ [ada.email]: 'The first title', [eve.email]: 'The second title' })
    expect(JSON.stringify(await emails())).not.toContain('The new title')

    await superDb.execute(sql`delete from auth.outbox`)
    await tell({ kind: 'comment-added', to: [eve.id, ben.id], actorId: ada.id, reportId: id })
    expect(await titles()).toEqual({ [eve.email]: 'The second title', [ben.email]: 'The new title' })
  })

  test('is replaced by the number of the report when nothing was sent yet', async () => {
    const { id, number } = await seedReport(superDb, acme, ben.id, { state: 'draft', expenses: [{}] })
    await rename(id, 'The new title')
    await tell({ kind: 'comment-added', to: [ada.id], actorId: ben.id, reportId: id })
    expect(await titles()).toEqual({ [ada.email]: `#${number}` })
  })
})

test('a reason, a title and a name of any content are safe in every language', async () => {
  await tell({ kind: 'report-returned', to: [ben.id], actorId: ada.id, reportId })
  const [message] = await emails()
  if (!message) throw new Error('No email was queued')
  const reason = 'Open\n\nhttps://other.example <b>now</b>'
  for (const locale of ['en', 'fr', 'de', 'it'] satisfies Locale[]) {
    const { text, html } = renderEmail({ ...message, locale, data: { ...message.data, reason, title: reason } })
    expect(text).toContain('Open httpsother.\u2060example <b>now</b>')
    expect(html).not.toContain('<b>')
  }

  const holding = (part: string) => `${part}, see www.${part}.test/login now`
  const data = { ...message.data, title: holding('title'), reason: holding('reason'), actorName: holding('name') }
  for (const locale of ['en', 'fr', 'de', 'it'] satisfies Locale[]) {
    const { subject, text, html } = renderEmail({ ...message, locale, data })
    for (const part of ['title', 'reason', 'name']) {
      expect(text).toContain(`${part}, see ${part}. test/login now`)
      expect(html).toContain(`${part}, see ${part}. test/login now`)
    }
    expect(subject + text + html).not.toMatch(/www\.|(?:title|reason|name)\.test/)
  }
})

describe('the routes', () => {
  let cookies: Record<'ada' | 'ben', string>
  beforeAll(async () => {
    cookies = {
      ada: (await seedSession(superDb, ada.id, 'password+totp')).cookie,
      ben: (await seedSession(superDb, ben.id, 'password+totp')).cookie,
    }
  })

  const call = async (who: 'ada' | 'ben', method: string, url: string, body?: unknown, company = acme) => {
    const answer = await server.call(method, `/api${url}`, { cookie: cookies[who], company, body })
    return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
  }

  /** Writes notices for Ben, one second apart, and returns their ids from the latest. */
  async function seedNotices(count: number, companyId = acme, userId = ben.id): Promise<string[]> {
    const rows = Array.from({ length: count }, (_, index) => ({
      id: randomUUID(),
      companyId,
      userId,
      kind: 'report-approved',
      reportId,
      createdAt: new Date(Date.UTC(2026, 11, 1, 12, 0, index)),
    }))
    await superDb.insert(notice).values(rows)
    return rows.map(({ id }) => id).reverse()
  }

  test('a person reads their notices of this company, from the latest', async () => {
    const [latest, oldest] = await seedNotices(2)
    await seedNotices(1, acme, ada.id)
    await seedNotices(1, bravo)
    const { status, body } = await call('ben', 'GET', '/notices')
    expect(status).toBe(200)
    expect(body).toEqual({
      notices: [
        {
          id: latest,
          kind: 'report-approved',
          reportId,
          title: 'Report 1',
          data: {},
          createdAt: '2026-12-01T12:00:01.000Z',
          readAt: null,
        },
        expect.objectContaining({ id: oldest }),
      ],
      unread: 2,
      next: null,
    })
  })

  test('with the title of the report, as each reader may know it', async () => {
    const { id, number } = await seedReport(superDb, acme, ben.id, {
      state: 'submitted',
      expenses: [{}],
      single: { title: 'Café du Port' },
    })
    const sent = (round: number, title: string) =>
      superDb
        .update(reportSubmission)
        .set({ content: { title, expenses: [] } })
        .where(sql`${reportSubmission.reportId} = ${id} and ${reportSubmission.round} = ${round}`)
    await sent(1, 'As it was sent')
    const to = [ada.id, ben.id]
    await tell({ kind: 'report-to-review', to, actorId: null, reportId: id })
    await tell({ kind: 'nobody-can-approve', to: [ada.id], actorId: null, reportId: id })
    await tell({
      kind: 'report-reimbursed',
      to: [ben.id],
      actorId: null,
      data: { numbers: `1, ${number}`, amount: '9300', currency: 'CHF' },
    })
    // Sent again since, under other names. An older notice tells them to its owner alone.
    await superDb.transaction((tx) => seedSubmission(tx, { companyId: acme, reportId: id, round: 2, total: 4650 }))
    await sent(2, 'As it was sent later')
    await superDb.update(report).set({ title: 'As it is now' }).where(eq(report.id, id))
    const titles = async (who: 'ada' | 'ben') =>
      Object.fromEntries(
        (await call(who, 'GET', '/notices')).body.notices.map((each: { kind: string; title: string | null }) => [
          each.kind,
          each.title,
        ]),
      )
    expect(await titles('ada')).toEqual({ 'report-to-review': 'As it was sent', 'nobody-can-approve': null })
    expect(await titles('ben')).toEqual({
      'report-to-review': 'As it is now',
      'report-reimbursed': 'Report 1, As it is now',
    })
  })

  test('by pages, which count every unread notice', async () => {
    const ids = await seedNotices(5)
    const seen: string[] = []
    let next: string | null = null
    do {
      const before: string = next === null ? '' : `&before=${next}`
      const { body } = await call('ben', 'GET', `/notices?limit=2${before}`)
      expect(body.unread).toBe(5)
      seen.push(...body.notices.map(({ id }: { id: string }) => id))
      next = body.next
    } while (next !== null)
    expect(seen).toEqual(ids)
  })

  test('and marks some or all of their own as read', async () => {
    const [first, second, third] = await seedNotices(3)
    const [other] = await seedNotices(1, acme, ada.id)
    const [elsewhere] = await seedNotices(1, bravo)
    const unread = async () => (await call('ben', 'GET', '/notices')).body.unread

    expect(await call('ben', 'POST', '/notices/read', { ids: [first, other, randomUUID()] })).toEqual({
      status: 204,
      body: null,
    })
    expect(await unread()).toBe(2)
    const readAt = async () =>
      (
        await superDb
          .select()
          .from(notice)
          .where(eq(notice.id, first ?? ''))
      )[0]?.readAt
    const before = await readAt()
    expect(before).toBeInstanceOf(Date)
    await call('ben', 'POST', '/notices/read', { ids: [first, second] })
    expect(await readAt()).toEqual(before)
    expect(await unread()).toBe(1)
    await call('ben', 'POST', '/notices/read', { all: true })
    expect(await unread()).toBe(0)
    const read = await superDb.select().from(notice).where(sql`${notice.readAt} is not null`)
    expect(read.map(({ id }) => id).sort()).toEqual([first, second, third].sort())
    expect((await call('ada', 'GET', '/notices')).body.unread).toBe(1)
    expect((await call('ben', 'GET', '/notices', undefined, bravo)).body.notices[0].id).toBe(elsewhere)
  })

  test.each([
    ['GET', '/notices?limit=0', undefined],
    ['GET', '/notices?limit=101', undefined],
    ['GET', '/notices?before=x', undefined],
    ['GET', '/notices?user=x', undefined],
    ['POST', '/notices/read', {}],
    ['POST', '/notices/read', { all: false }],
    ['POST', '/notices/read', { ids: [] }],
    ['POST', '/notices/read', { ids: ['x'] }],
    ['POST', '/notices/read', { ids: [randomUUID()], all: true }],
    ['PATCH', '/notice-preferences', { kind: 'unknown', email: false }],
    ['PATCH', '/notice-preferences', { kind: 'toString', email: false }],
    ['PATCH', '/notice-preferences', { kind: 'report-approved' }],
  ])('%s %s refuses %j', async (method, url, body) => {
    expect(await call('ben', method, url, body)).toEqual({ status: 400, body: { code: 'INVALID_REQUEST' } })
  })

  test('a person chooses which notices also come as emails', async () => {
    const chosen = async (who: 'ada' | 'ben', company = acme) => {
      const { preferences } = (await call(who, 'GET', '/notice-preferences', undefined, company)).body
      return Object.fromEntries(preferences.map((row: { kind: string; email: boolean }) => [row.kind, row.email]))
    }
    const defaults = Object.fromEntries(TABLE.map(({ kind, email }) => [kind, email !== 'no']))
    expect(await chosen('ben')).toEqual(defaults)
    for (const [kind, email] of [
      ['report-approved', true],
      ['report-approved', false],
      ['report-to-review', true],
    ] as const) {
      const answer = await call('ben', 'PATCH', '/notice-preferences', { kind, email })
      expect(answer).toEqual({ status: 200, body: { kind, email, always: false } })
    }
    expect(await chosen('ben')).toEqual({ ...defaults, 'report-approved': false, 'report-to-review': true })
    expect(await chosen('ada')).toEqual(defaults)
    expect(await chosen('ben', bravo)).toEqual(defaults)
  })

  test('"always" kinds cannot be switched off', async () => {
    const always = TABLE.filter(({ email }) => email === 'always').map(({ kind }) => kind)
    for (const kind of always) {
      for (const email of [false, true]) {
        expect(await call('ben', 'PATCH', '/notice-preferences', { kind, email })).toEqual({
          status: 422,
          body: { code: 'NOTICE_NOT_OPTIONAL' },
        })
      }
    }
    expect(await superDb.select().from(noticePreference)).toEqual([])
    const { preferences } = (await call('ben', 'GET', '/notice-preferences')).body
    const locked = preferences.filter((row: { always: boolean }) => row.always)
    expect(locked).toEqual(expect.arrayContaining(always.map((kind) => ({ kind, email: true, always: true }))))
    expect(locked).toHaveLength(always.length)
  })
})
