import { json, mockApi } from '../../../../test/api-mock.ts'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import type { Comment, Finding, ReportExpense, Step, WholeReport } from './reportData.ts'

// The report of a test, and the answers of the API around it.

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f${end}`
export const REPORT = id('0e05')
export const ACME = id('0a01')
export const LUC = { userId: id('0c03'), name: 'Luc Morel' }
export const MIA = { userId: id('0c04'), name: 'Mia Keller' }
export const JONAS = { userId: id('0c05'), name: 'Jonas Weber' }
export const MEALS = id('0d01')
export const NORDWIND = id('0d02')
const RECEIPT = id('0f01')

export function expenseOf(change: Partial<ReportExpense> = {}): ReportExpense {
  return {
    id: id('1001'),
    version: 3,
    kind: 'purchase',
    reportId: REPORT,
    spentOn: '2026-03-03',
    datePrinted: null,
    merchant: 'Gasthaus Krone',
    merchantLatin: null,
    note: null,
    categoryId: MEALS,
    projectId: null,
    country: 'CH',
    currency: 'CHF',
    currencyDigits: 2,
    amount: 6250,
    tip: null,
    companyAmount: 6250,
    rate: '1',
    rateSource: 'same',
    rateDay: null,
    receiptId: RECEIPT,
    confirmedFields: [],
    attendees: [],
    lines: [{ vatRate: 810, gross: 6250, vat: 468 }],
    taxes: [],
    trip: null,
    wasSent: false,
    ...WITHOUT_POLICY,
    missing: [],
    findings: [],
    comments: [],
    ...change,
  }
}

/** A meal in Osaka, paid in yen. */
export const osaka = (change: Partial<ReportExpense> = {}) =>
  expenseOf({
    id: id('1002'),
    spentOn: '2026-03-04',
    merchant: '居酒屋 あおい灯り',
    merchantLatin: 'Aoi Akari',
    country: 'JP',
    currency: 'JPY',
    currencyDigits: 0,
    amount: 4180,
    companyAmount: 2215,
    rate: '0.0053',
    rateSource: 'ecb',
    rateDay: '2026-03-04',
    lines: [{ vatRate: 0, gross: 4180, vat: 0 }],
    taxes: [{ label: 'Consumption tax', rate: 1000, amount: 380 }],
    ...change,
  })

export const trip = (change: Partial<ReportExpense> = {}) =>
  expenseOf({
    id: id('1003'),
    kind: 'mileage',
    merchant: null,
    amount: 3600,
    companyAmount: 3600,
    receiptId: null,
    lines: [],
    trip: { vehicleId: id('1103'), from: 'Zurich', to: 'Winterthur', metres: 48_000, measured: null },
    ...change,
  })

export const finding = (kind: Finding['kind'], change: Partial<Finding> = {}): Finding => ({
  kind,
  level: 'warn',
  rule: null,
  otherExpenseId: null,
  explanation: null,
  ...change,
})

export const comment = (body: string, change: Partial<Comment> = {}): Comment => ({
  id: crypto.randomUUID(),
  by: MIA,
  body,
  expenseId: null,
  createdAt: '2026-03-11T09:00:00.000Z',
  ...change,
})

export const step = (action: Step['action'], to: Step['to'], day: string, change: Partial<Step> = {}): Step => ({
  round: 1,
  action,
  from: null,
  to,
  by: LUC,
  reason: null,
  at: `${day}T10:00:00.000Z`,
  ...change,
})

export const CREATED = step('create', 'draft', '2026-03-05')
export const SENT = step('submit', 'submitted', '2026-03-10')
export const APPROVED = step('approve', 'approved', '2026-03-12', { by: MIA })
export const APPROVAL: WholeReport['approvals'][number] = {
  round: 1,
  level: 1,
  decision: 'approved',
  by: MIA,
  actingFor: null,
  reason: null,
  at: APPROVED.at,
}

export function reportOf(change: Partial<WholeReport> = {}): WholeReport {
  const expenses = change.expenses ?? [expenseOf(), osaka()]
  const paid = Map.groupBy(expenses, ({ currency }) => currency)
  return {
    id: REPORT,
    number: 12,
    title: 'Zurich client visit',
    single: false,
    state: 'draft',
    version: 4,
    currency: 'CHF',
    total: expenses.reduce((sum, { companyAmount }) => sum + (companyAmount ?? 0), 0),
    reversesId: null,
    createdAt: CREATED.at,
    submittedAt: null,
    round: 1,
    level: 1,
    owner: LUC,
    totals: [...paid].flatMap(([currency, list]) =>
      currency === null ? [] : [{ currency, amount: list.reduce((sum, { amount }) => sum + (amount ?? 0), 0) }],
    ),
    asSentInRound: null,
    reversedBy: null,
    expenses,
    comments: [],
    steps: [CREATED],
    approvals: [],
    actions: ['edit', 'delete', 'submit', 'comment'],
    waitingFor: [],
    ...change,
  }
}

/** One expense that was sent on its own. */
export const singleOf = (change: Partial<WholeReport> = {}) =>
  reportOf({ single: true, title: 'Gasthaus Krone', expenses: [expenseOf()], ...change })

/** What is there once the report was sent. */
export const sentOf = (report: WholeReport): WholeReport => ({
  ...report,
  state: 'submitted',
  version: report.version + 1,
  steps: [...report.steps, { ...SENT, round: report.round }],
  actions: ['withdraw', 'comment'],
  waitingFor: [MIA.name],
})

type Answers = Parameters<typeof mockApi>[0]

/**
 * Signs someone in and answers with the reports in turn, one each time the page asks: the last one stays. A further
 * answer can come from `answers`.
 */
export function openApi(reports: WholeReport | WholeReport[], answers: Answers = {}, person = LUC) {
  const turns = [reports].flat()
  let turn = 0
  return mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: person.userId, name: person.name, email: 'someone@acme.test', locale: 'en' },
        method: 'password',
        next: null,
        ssoCompanyId: null,
      }),
    'GET /api/companies': () =>
      json({ companies: [{ id: ACME, name: 'Acme', roles: ['employee'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/categories': () => json({ categories: [{ id: MEALS, name: 'Meals' }] }),
    'GET /api/projects': () => json({ projects: [{ id: NORDWIND, name: 'Nordwind' }] }),
    [`GET /api/receipts/${RECEIPT}`]: () =>
      json({
        id: RECEIPT,
        name: 'lunch.jpg',
        preview: { state: 'failed', error: null, pages: [], pageCount: null },
        reading: null,
      }),
    [`GET /api/reports/${REPORT}`]: () => json(turns[Math.min(turn++, turns.length - 1)]),
    ...answers,
  })
}
