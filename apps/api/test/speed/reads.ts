import { sql } from 'drizzle-orm'
import type { Db } from '../../src/db/client.ts'
import type { LargeCompany } from '../support/two-years.ts'

export type Who = 'admin' | 'accountant' | 'manager' | 'employee'
/** `route` is the address as the web app writes it, and `url` the one that is asked. */
export type Read = {
  who: Who
  route: string
  url: string
  /** For a list that comes in pages: the second page and the last one are asked for too. */
  isList?: boolean
}

const EVERYONE: readonly Who[] = ['employee', 'manager', 'accountant', 'admin']

/** What streams a file: those of the receipts are not there. Who may see one is asked in `/api/receipts/{id}` too. */
export const NOT_MEASURED = [
  '/api/receipts/{id}/pages/{page}',
  '/api/receipts/{id}/original',
  '/api/exports/{id}/receipts',
  '/api/look/assets/{id}',
]

/** Every `GET` of the web app, as each role whose pages ask it, with the parameters that they send. */
export async function readsOf(superDb: Db, { id: company, employee, manager }: LargeCompany): Promise<Read[]> {
  const one = async (query: ReturnType<typeof sql>): Promise<string> => {
    const [row] = (await superDb.execute<{ id: string }>(query)).rows
    if (!row) throw new Error('The company lacks what a page shows')
    return row.id
  }
  const inCompany = sql`r.company_id = ${company}`
  const size = sql`(select count(*) from app.expense e where e.company_id = r.company_id and e.report_id = r.id)`
  const longest = (state: string) =>
    one(sql`select r.id from app.report r
      where ${inCompany} and r.owner_id = ${employee} and r.state = ${state} order by ${size} desc limit 1`)
  const [draft, submitted, reviewed] = [await longest('draft'), await longest('submitted'), await longest('reviewed')]
  /** One that went back to its owner, which its manager sees as it was sent. */
  const returned = await one(sql`select a.report_id as id from app.approval a join app.report r
    on r.company_id = a.company_id and r.id = a.report_id
    where ${inCompany} and a.actor_id = ${manager} and a.decision = 'correction' limit 1`)
  const [last, first] = [
    await one(sql`select e.id from app.export e where e.company_id = ${company} order by e.number desc limit 1`),
    await one(sql`select b.id from app.payment_batch b where b.company_id = ${company} order by b.number limit 1`),
  ]
  const receiptIn = (report: string) =>
    one(sql`select e.receipt_id as id from app.expense e
      where e.company_id = ${company} and e.report_id = ${report} and e.receipt_id is not null limit 1`)
  const [oldReceipt, sentReceipt] = [await receiptIn(reviewed), await receiptIn(submitted)]
  const loose = await one(sql`select e.id from app.expense e
    where e.company_id = ${company} and e.owner_id = ${employee} and e.report_id is null limit 1`)
  const today = new Date().toISOString().slice(0, 10)

  const read = (who: Who | readonly Who[], route: string, query = '', more: Partial<Read> = {}): Read[] =>
    [who].flat().map((each) => ({ who: each, route, url: route + query, ...more }))
  const about = (who: Who | readonly Who[], route: string, id: string, query = ''): Read[] =>
    read(who, route, '', { url: route.replace('{id}', id) + query })
  const list = { isList: true }
  const states = ['draft', 'submitted', 'approved', 'reviewed', 'exported']
  return [
    // The frame of every page.
    ...read(EVERYONE, '/api/session'),
    ...read('employee', '/api/setup'),
    ...read(EVERYONE, '/api/companies'),
    ...read(EVERYONE, '/api/companies/current'),
    ...read('employee', '/api/look', `?company=${company}`),
    ...read(EVERYONE, '/api/notices', '?limit=5'),
    // My expenses, a new expense, a trip and a report.
    ...read(EVERYONE, '/api/expenses', '?limit=100&report=open&receipts=true', list),
    ...read('employee', '/api/expenses', '?limit=100&report=none'),
    ...read(EVERYONE, '/api/expenses', '?limit=100', list),
    ...read('employee', '/api/expenses', '?limit=20'),
    ...about('employee', '/api/expenses/{id}', loose),
    ...states.flatMap((state) => read('employee', '/api/reports', `?limit=100&state=${state}&details=true`)),
    ...read('employee', '/api/reports', '?limit=100&state=draft'),
    ...read(EVERYONE, '/api/reports', '?limit=10&state=reimbursed', list),
    ...about('employee', '/api/reports/{id}', draft),
    ...about('employee', '/api/reports/{id}', submitted),
    ...about('manager', '/api/reports/{id}', submitted),
    ...about('manager', '/api/reports/{id}', returned),
    ...about('accountant', '/api/reports/{id}', reviewed),
    ...about('employee', '/api/receipts/{id}', sentReceipt),
    ...about('manager', '/api/receipts/{id}', sentReceipt),
    ...about('accountant', '/api/receipts/{id}', oldReceipt),
    ...read(EVERYONE, '/api/bank-account'),
    ...read(EVERYONE, '/api/reading'),
    ...read('employee', '/api/maps'),
    ...read('employee', '/api/about'),
    ...read('employee', '/api/vehicles'),
    ...read('employee', '/api/mileage/options', `?day=${today}`),
    ...read(EVERYONE, '/api/people/me'),
    ...read(EVERYONE, '/api/categories'),
    ...read(EVERYONE, '/api/projects'),
    ...read(EVERYONE, '/api/rules'),
    ...read(EVERYONE, '/api/accounting-settings'),
    ...read('employee', '/api/vat-rates', `?day=${today}`),
    // What waits for a decision, for accounting and for a payment.
    ...read('manager', '/api/approvals', '?limit=100', list),
    ...['approved', 'reviewed', 'exported', 'reimbursed'].flatMap((state) =>
      read('accountant', '/api/review', `?limit=50&state=${state}`, list),
    ),
    ...read('accountant', '/api/review', '?limit=1&state=approved'),
    ...read('accountant', '/api/review', `?limit=50&state=reimbursed&from=${yearsAgo(1)}&to=${today}`, list),
    ...read('accountant', '/api/review/foreign-taxes', `?from=${yearsAgo(1)}&to=${today}`),
    ...read('accountant', '/api/exports/ready'),
    ...read('accountant', '/api/exports', '', list),
    ...about('accountant', '/api/exports/{id}/file', last, '?format=csv'),
    ...read('accountant', '/api/payments/ready'),
    ...read('accountant', '/api/payments', '', list),
    ...about('accountant', '/api/payments/{id}/file', first),
    ...read('accountant', '/api/company-account'),
    // The settings, the people and what each person sees of their own.
    ...read(['admin', 'accountant'], '/api/bank-accounts/pending'),
    ...read(['admin', 'manager', 'accountant'], '/api/mileage/rates'),
    ...read('admin', '/api/people'),
    ...read('admin', '/api/teams'),
    ...read('admin', '/api/members'),
    ...read('admin', '/api/invitations'),
    ...read('admin', '/api/sso/providers'),
    ...read('admin', '/api/look/draft'),
    ...read(EVERYONE, '/api/notices', '', list),
    ...read('employee', '/api/notice-preferences'),
    ...read('manager', '/api/people/approvers'),
    ...read('employee', '/api/account/sessions'),
    ...read(['admin', 'accountant'], '/api/audit-events', '?limit=50'),
    ...read('admin', '/api/audit-events', '?limit=50&before=30000'),
    ...read('admin', '/api/audit-events', '?limit=50&before=51'),
    ...read('admin', '/api/audit-events/check'),
    // No page asks for the first two yet.
    ...read('admin', '/api/setting-changes', '', list),
    ...read('admin', '/api/privacy/retention'),
    ...read('accountant', '/api/mileage/years/{year}', '', { url: `/api/mileage/years/${today.slice(0, 4)}` }),
  ]
}

function yearsAgo(years: number): string {
  const day = new Date()
  day.setUTCFullYear(day.getUTCFullYear() - years)
  return day.toISOString().slice(0, 10)
}
