import { json as answer, type json } from '../../../../test/api-mock.ts'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import type { Comment, SentExpense, Waiting, WholeReport } from './reports.ts'

// What the API answers about the reports of the tests: two that nothing was found in, and one to look at.

export const ACME = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
export const mia = { userId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Mia Keller' }
export const luc = { userId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c04', name: 'Luc Morel' }
export const elena = { userId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c05', name: 'Elena Bianchi' }

const id = (last: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f${last}`
export const BERN = id('1001')
export const DINER = id('1002')
export const ZURICH = id('1003')
export const LUNCH = id('2001')
export const TRAM = id('2002')

export function waiting(change: Partial<Waiting> = {}): Waiting {
  return {
    id: BERN,
    number: 12,
    title: 'Bern customer day',
    single: false,
    version: 3,
    owner: luc,
    submittedAt: '2026-03-10T09:00:00.000Z',
    total: 12_450,
    currency: 'CHF',
    totals: [{ currency: 'CHF', amount: 12_450 }],
    count: 3,
    findings: [],
    flagged: false,
    notChecked: false,
    actingFor: null,
    level: 1,
    ...change,
  }
}

export const bern = waiting()
export const diner = waiting({
  id: DINER,
  title: 'Lantern Street Diner',
  single: true,
  count: 1,
  total: 5349,
  version: 2,
})
export const zurich = waiting({
  id: ZURICH,
  title: 'Zurich client visit',
  count: 2,
  total: 6770,
  version: 5,
  flagged: true,
  findings: [
    { kind: 'limit', level: 'warn', count: 1 },
    { kind: 'differs-from-reading', level: 'warn', count: 1 },
  ],
})

export function expenseOf(change: Partial<SentExpense> = {}): SentExpense {
  return {
    id: LUNCH,
    version: 1,
    reportId: ZURICH,
    datePrinted: null,
    currencyDigits: 2,
    confirmedFields: [],
    wasSent: false,
    ...WITHOUT_POLICY,
    missing: [],
    kind: 'purchase',
    spentOn: '2026-03-09',
    merchant: 'Zunfthaus am Bach',
    merchantLatin: null,
    note: null,
    categoryId: 'meals',
    projectId: null,
    country: 'CH',
    currency: 'CHF',
    amount: 6250,
    tip: null,
    companyAmount: 6250,
    rate: null,
    rateSource: 'same',
    rateDay: null,
    receiptId: null,
    attendees: [],
    lines: [{ vatRate: 810, gross: 6250, vat: 468 }],
    taxes: [],
    trip: null,
    findings: [],
    comments: [],
    ...change,
  }
}

export const comment = (body: string, change: Partial<Comment> = {}): Comment => ({
  id: `comment ${body}`,
  by: luc,
  body,
  expenseId: null,
  createdAt: '2026-03-10T09:00:00.000Z',
  ...change,
})

export const lunch = expenseOf({
  comments: [comment('Our client chose the place.', { expenseId: LUNCH })],
  findings: [
    {
      kind: 'limit',
      level: 'warn',
      rule: { kind: 'limit', max: 3000, currency: 'CHF' },
      otherExpenseId: null,
      explanation: 'It was the only free table.',
    },
    {
      kind: 'differs-from-reading',
      level: 'warn',
      rule: null,
      detail: { fields: [{ field: 'amount', read: '52.50', sent: '62.50' }] },
      otherExpenseId: null,
      explanation: null,
    },
    {
      kind: 'typed-by-hand',
      level: 'warn',
      rule: null,
      detail: { fields: [{ field: 'merchant', read: null, sent: 'Zunfthaus am Bach' }] },
      otherExpenseId: null,
      explanation: null,
    },
  ],
})
export const tram = expenseOf({
  id: TRAM,
  merchant: 'Trambahn Nord',
  categoryId: 'transport',
  amount: 520,
  companyAmount: 520,
  lines: [{ vatRate: 810, gross: 520, vat: 39 }],
  comments: [comment('Two tickets, there and back.', { expenseId: TRAM })],
})

export function whole(of: Waiting, change: Partial<WholeReport> = {}): WholeReport {
  const { title, single, version, owner, total, currency, level, submittedAt } = of
  return {
    ...{ id: of.id, title, single, version, owner, total, currency, level, submittedAt },
    number: 12,
    state: 'submitted',
    reversesId: null,
    reversedBy: null,
    createdAt: '2026-03-10T08:00:00.000Z',
    asSentInRound: null,
    steps: [],
    waitingFor: ['Mia Keller'],
    round: 1,
    totals: [{ currency, amount: total }],
    expenses: [tram],
    comments: [],
    approvals: [],
    actions: ['approve', 'refuse', 'ask-correction', 'comment'],
    ...change,
  }
}

type Answers = Record<string, (body: unknown, request: Request) => ReturnType<typeof json>>

/** The answers of the server to a manager whose queue holds these reports. */
export function answersFor(queue: () => readonly Waiting[], roles: readonly string[] = ['manager']): Answers {
  return {
    'GET /api/setup': () => answer({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      answer({
        user: { id: mia.userId, name: mia.name, email: 'mia@acme.test', locale: 'en' },
        method: 'password+totp',
        next: null,
        ssoCompanyId: null,
      }),
    'GET /api/companies': () => answer({ companies: [{ id: ACME, name: 'Acme', roles, ssoRequired: false }] }),
    'GET /api/companies/current': () => answer({}),
    'GET /api/approvals': () => answer({ reports: queue(), next: null }),
    'GET /api/categories': () =>
      answer({
        categories: [
          { id: 'meals', name: 'Meals', kind: 'meal', needsAttendees: true, position: 1, archived: false },
          { id: 'transport', name: 'Transport', kind: null, needsAttendees: false, position: 2, archived: false },
        ],
      }),
    'GET /api/projects': () => answer({ projects: [] }),
    [`GET /api/reports/${BERN}`]: () => answer(whole(bern)),
    [`GET /api/reports/${DINER}`]: () =>
      answer(whole(diner, { expenses: [expenseOf({ merchant: 'Lantern Street Diner' })] })),
    [`GET /api/reports/${ZURICH}`]: () => answer(whole(zurich, { expenses: [tram, lunch] })),
  }
}
