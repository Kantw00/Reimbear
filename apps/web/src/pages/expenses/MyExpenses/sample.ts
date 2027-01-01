import type { SampleCategory, SampleExpense, SampleReceipt, SampleReport } from '../../../../test/home-answers.ts'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'

// Expenses, reports and receipts for the tests of this page.

/** Days of this year are written without it. */
const YEAR = new Date().getFullYear()

let last = 0
export const newId = () => `6f1a4b52-0c1e-4d3a-9a55-${String(++last).padStart(12, '0')}`

export const MIA = { userId: newId(), name: 'Mia Keller' }
export const LUC = { userId: newId(), name: 'Luc Morel' }

/** A lunch in Zurich that is complete, in no report. */
export function expenseOf(changes: Partial<SampleExpense> = {}): SampleExpense {
  return {
    id: newId(),
    version: 1,
    kind: 'purchase',
    reportId: null,
    spentOn: `${YEAR}-03-05`,
    datePrinted: null,
    merchant: 'Bistro Gleis Sieben',
    merchantLatin: null,
    note: null,
    categoryId: null,
    projectId: null,
    country: 'CH',
    currency: 'CHF',
    currencyDigits: 2,
    amount: 2350,
    tip: null,
    companyAmount: changes.amount ?? 2350,
    rate: '1',
    rateSource: 'same',
    rateDay: null,
    receiptId: null,
    confirmedFields: [],
    attendees: [],
    lines: [],
    taxes: [],
    trip: null,
    wasSent: false,
    ...WITHOUT_POLICY,
    missing: [],
    findings: [],
    ...changes,
  }
}

/** An expense of which nobody typed anything yet: the form has kept its receipt, and starts at home. */
export const untouchedOf = (receiptId: string, changes: Partial<SampleExpense> = {}) =>
  expenseOf({
    receiptId,
    merchant: null,
    spentOn: null,
    amount: null,
    companyAmount: null,
    currencyDigits: null,
    rate: null,
    rateSource: null,
    missing: ['spentOn', 'merchant', 'categoryId', 'amount'],
    ...changes,
  })

export const PARKING: SampleCategory = {
  id: newId(),
  name: 'Parking and tolls',
  kind: 'parking',
  needsAttendees: false,
  position: 1,
  archived: false,
}

type Held = SampleReport['expenses'][number]
type Step = SampleReport['steps'][number]

/** A report with these expenses, or one expense that was sent on its own. */
export function reportOf(
  changes: Partial<Omit<SampleReport, 'expenses'>> & { expenses: SampleExpense[] },
): SampleReport {
  const id = changes.id ?? newId()
  const { expenses, ...rest } = changes
  return {
    id,
    number: last,
    title: expenses[0]?.merchant ?? 'Report',
    single: false,
    state: 'draft',
    version: 1,
    currency: 'CHF',
    total: expenses.reduce((sum, { companyAmount }) => sum + (companyAmount ?? 0), 0),
    reversesId: null,
    reversedBy: null,
    createdAt: `${YEAR}-03-06T09:00:00.000Z`,
    submittedAt: rest.state === undefined || rest.state === 'draft' ? null : `${YEAR}-03-09T09:00:00.000Z`,
    round: 1,
    level: 1,
    owner: LUC,
    totals: [],
    asSentInRound: null,
    comments: [],
    steps: [],
    approvals: [],
    actions: [],
    waitingFor: [],
    ...rest,
    expenses: expenses.map((expense) => ({
      ...expense,
      reportId: id,
      findings: expense.findings.map((finding) => ({ rule: null, ...finding })) as Held['findings'],
      comments: [],
    })),
  }
}

/** The step that brought a report back to its owner. */
export const backBy = (action: Step['action'], reason: string | null): Step => ({
  round: 1,
  action,
  from: 'submitted',
  to: 'draft',
  by: action === 'withdraw' ? LUC : MIA,
  reason,
  at: `${YEAR}-03-10T09:00:00.000Z`,
})

const field = (value: unknown, certain = true) => ({ value, certain })

/** A receipt that was read without a doubt, but for these fields, and with these other values. */
export function receiptOf(
  changes: Partial<SampleReceipt> = {},
  doubtful: string[] = [],
  values: Record<string, unknown> = {},
): SampleReceipt {
  const fields = {
    merchant: field('Parkhaus Steinbrücke'),
    country: field('CH'),
    date: field(`${YEAR}-03-11`),
    total: field(1800),
    currency: field('CHF'),
    taxes: field([]),
    tip: field(null),
    kind: field('parking'),
  }
  return {
    id: newId(),
    name: 'photo.jpg',
    size: 1000,
    sha256: 'a'.repeat(64),
    receivedAt: `${YEAR}-03-11T08:41:00.000Z`,
    preview: { state: 'ready', error: null, pages: [{ width: 800, height: 1200 }], pageCount: 1 },
    reading: {
      state: 'done',
      reason: null,
      fields: {
        ...Object.fromEntries(
          Object.entries(fields).map(([name, { value }]) => {
            const read = Object.hasOwn(values, name) ? values[name] : value
            return [name, field(read, read !== null && !doubtful.includes(name))]
          }),
        ),
        merchantLatin: null,
        categoryId: Object.hasOwn(values, 'categoryId') ? values.categoryId : PARKING.id,
        ...(values.facts !== undefined && { facts: values.facts }),
      },
    },
    ...changes,
  }
}
