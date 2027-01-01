import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ABOVE_IN_ZURICH } from '../../../../test/acme-policy.ts'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'

// The days of the samples are of this year.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-20T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

const ACME = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const TRAVEL = { id: 'c-travel', name: 'Travel', account: '5820', accountName: 'Travel' }
const MEALS = { id: 'c-meals', name: 'Meals', account: '5821', accountName: 'Meals' }
const NO_ACCOUNT = { id: 'c-gifts', name: 'Gifts', account: null, accountName: null }

type Report = {
  id: string
  title: string
  version: number
  single?: boolean
  state?: string
  reversesId?: string
  reversed?: boolean
  /** How many expenses it has and what they come to, whatever the page shows of it. */
  whole?: { expenses: number; amount: number }
}

const reportOf = ({ id, title, version, single = false, state = 'approved', ...more }: Report) => ({
  ...{ id, number: 7, title, single, state, version },
  ...{ reversesId: more.reversesId ?? null, reversed: more.reversed ?? false },
  submittedAt: '2026-03-12T09:00:00.000Z',
})

/** A line at 8.1% that is booked on an account, as the server answers it. */
const lineOf = (gross: number, vat: number, more: object = {}) => ({
  ...{ position: 1, vatRate: 810, gross, vat, account: null, vatAccount: null, recoveryPercent: null, problems: [] },
  booked: {
    ...{ gross, vat, recoverable: vat, percent: 100, account: '5820', accountName: 'Travel' },
    ...{ vatAccount: '1171', vatAccountName: 'Input VAT' },
  },
  ...more,
})

const expenseOf = (id: string, merchant: string, report: Report, amount: number, more: object = {}) => ({
  report: { ...reportOf(report), ...(report.whole ?? { expenses: 1, amount }) },
  owner: { userId: 'u-luc', name: 'Luc Morel' },
  ...{ id, version: 3, kind: 'purchase', spentOn: '2026-03-03', merchant, merchantLatin: null, note: null, trip: null },
  ...{ country: 'CH', currency: 'CHF', currencyDigits: 2, amount, companyAmount: amount },
  ...{ rate: '1', rateSource: 'same', rateDay: null, receiptId: null, project: null, taxes: [], findings: [] },
  ...{ category: { id: TRAVEL.id, name: TRAVEL.name }, doubts: [], lines: [lineOf(amount, 629)] },
  ...more,
})

const ZURICH = {
  ...{ id: 'r-zurich', title: 'Zurich client visit', version: 5 },
  whole: { expenses: 2, amount: 14_100 },
}
const DINER = {
  ...{ id: 'r-diner', title: 'Lantern Street Diner', version: 2, single: true },
  whole: { expenses: 1, amount: 5349 },
}

const train = expenseOf('e-train', 'Alpenbahn', ZURICH, 8400)
const lunch = expenseOf('e-lunch', 'Restaurant Kornblume', ZURICH, 5700, {
  category: { id: MEALS.id, name: MEALS.name },
  findings: [
    { kind: 'limit', level: 'warn', rule: null, otherExpenseId: null, explanation: 'Two guests' },
    {
      ...{ kind: 'differs-from-reading', level: 'warn', rule: null, otherExpenseId: null, explanation: null },
      detail: { fields: [{ field: 'amount', read: '48.00', sent: '57.00' }] },
    },
  ],
  lines: [
    lineOf(4500, 337, { booked: { ...lineOf(4500, 337).booked, account: '5821', accountName: 'Meals' } }),
    lineOf(1200, 30, { position: 2, vatRate: 260 }),
  ],
})
const diner = expenseOf('e-diner', 'Lantern Street Diner', DINER, 6771, {
  ...{ country: 'US', currency: 'USD', companyAmount: 5349, taxes: [{ label: 'Sales tax', rate: 888, amount: 471 }] },
  lines: [lineOf(6771, 0, { vatRate: 0, booked: { ...lineOf(5349, 0).booked, vatAccount: null } })],
})

type Expense = ReturnType<typeof expenseOf>

const pageOf = (expenses: Expense[], next: string | null = null, count = expenses.length) => ({
  expenses,
  totals: {
    expenses: count,
    amount: expenses.reduce((sum, { companyAmount }) => sum + companyAmount, 0),
    currency: 'CHF',
  },
  next,
})

const queryOf = (request: Request) => Object.fromEntries(new URL(request.url).searchParams)

/** The menu asks for its number with a page of one line. */
const isCount = (request: Request) => queryOf(request).limit === '1' && queryOf(request).before === undefined

/** Opens the page as an accountant. `lines` is what the table is answered at each moment. */
async function open(
  lines: (query: Record<string, string>) => object,
  answers: Parameters<typeof mockApi>[0] = {},
  address = '/review',
) {
  const user = userEvent.setup()
  const asked: Record<string, string>[] = []
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: 'u-jonas', name: 'Jonas Weber', email: 'jonas@acme.test', locale: 'en' },
        ...{ method: 'password+totp', next: null, ssoCompanyId: null },
      }),
    'GET /api/companies': () =>
      json({ companies: [{ id: ACME, name: 'Acme', roles: ['accountant'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/categories': () => json({ categories: [TRAVEL, MEALS, NO_ACCOUNT].map(categoryOf) }),
    'GET /api/projects': () => json({ projects: [{ id: 'p-fair', name: 'Trade fair', code: null, archived: false }] }),
    'GET /api/accounting-settings': () => json({ country: 'CH', currency: 'CHF' }),
    'GET /api/vat-rates': () => json({ country: { standard: 810, reduced: [380, 260] }, own: [], ownOnOtherDays: [] }),
    'GET /api/review': (_body, request) => {
      if (isCount(request) && queryOf(request).state === 'approved') return json(pageOf([], null, 9))
      asked.push(queryOf(request))
      return json(lines(queryOf(request)))
    },
    ...answers,
  })
  const app = renderApp(address)
  const sent = (key: string) => calls.filter((call) => call.key === key).map(({ body }) => body)
  return { user, asked, sent, ...app }
}

const categoryOf = (category: object) => ({
  kind: null,
  needsAttendees: false,
  position: 1,
  archived: false,
  ...category,
})
const grid = () => screen.findByRole('grid', { name: 'Expenses to review, by report' })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const all = () => pageOf([train, lunch, diner])

test('the lines stand by report, each with its account, its VAT and what is to check', async () => {
  const { asked } = await open(all)
  const table = await grid()
  expect(asked).toEqual([{ state: 'approved', limit: '50' }])
  expect(document.title).toBe('Review – Reimbear')
  const [, zurich, first, second, secondRate, alone, dinner] = within(table).getAllByRole('row')
  expect(zurich).toHaveTextContent(/Zurich client visit.*Luc Morel, sent on 12 March 2026.*141\.00/)
  expect(first).toHaveTextContent(/3 Mar.*Alpenbahn.*5820 Travel.*8\.1%.*6\.29.*84\.00/)
  expect(second).toHaveTextContent(/Restaurant Kornblume.*Above the limit.*5821 Meals.*8\.1%.*on 45\.00.*3\.37.*57\.00/)
  expect(secondRate).toHaveTextContent(/2\.6%.*on 12\.00.*0\.30/)
  expect(alone).toHaveTextContent(/Lantern Street Diner.*Luc Morel, sent on its own on 12 March 2026/)
  // The tax of another country is part of the cost, and nobody changes it here.
  expect(dinner).toHaveTextContent(/Foreign tax.*Sales tax.*53\.49.*USD.67\.71/)
  expect(screen.queryByRole('button', { name: /^VAT rate of Lantern/ })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a merchant with two names has the one in Latin letters first, as in the approvals', async () => {
  const bar = expenseOf('e-bar', '居酒屋 あおい灯り', ZURICH, 8400, { merchantLatin: 'Aoi Akari' })
  await open(() => pageOf([bar]))
  expect(await grid()).toHaveTextContent('Aoi Akari (居酒屋 あおい灯り)')
})

test('the menu says how many wait', async () => {
  await open(all)
  expect(await screen.findByRole('link', { name: 'Review 9 waiting' })).toBeInTheDocument()
})

test('the account is corrected by keyboard alone, and shows once the server has it', async () => {
  let answer: (response: Response) => void = () => {}
  const { user, sent } = await open(all, {
    'PATCH /api/review/expenses/e-train': () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      }),
  })
  const table = await grid()
  // One stop of the Tab key, whatever the number of lines.
  expect(
    within(table)
      .getAllByRole('button')
      .filter(({ tabIndex }) => tabIndex === 0),
  ).toHaveLength(0)
  within(table).getByRole('checkbox', { name: 'Select all' }).focus()
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}{ArrowRight}')
  const account = button('Account of Alpenbahn: 5820 Travel')
  expect(account).toHaveFocus()

  // Escape leaves without a change.
  await user.keyboard('{Enter}')
  const choice = screen.getByRole('combobox', { name: 'Account of Alpenbahn' })
  expect(choice).toHaveFocus()
  expect(within(choice).getByRole('option', { name: 'Gifts: no account' })).toBeInTheDocument()
  fireEvent.change(choice, { target: { value: MEALS.id } })
  await user.keyboard('{Escape}')
  expect(button('Account of Alpenbahn: 5820 Travel')).toHaveFocus()
  expect(sent('PATCH /api/review/expenses/e-train')).toEqual([])

  await user.keyboard('{Enter}')
  fireEvent.change(screen.getByRole('combobox', { name: 'Account of Alpenbahn' }), { target: { value: MEALS.id } })
  await user.keyboard('{Enter}')
  expect(sent('PATCH /api/review/expenses/e-train')).toEqual([{ version: 3, categoryId: MEALS.id }])
  expect(button('Account of Alpenbahn: 5820 Travel')).toHaveAttribute('aria-busy', 'true')
  answer(
    json({
      ...train,
      ...{ version: 4, report: { ...train.report, version: 6 }, category: { id: MEALS.id, name: MEALS.name } },
      lines: [lineOf(8400, 629, { booked: { ...lineOf(8400, 629).booked, account: '5821', accountName: 'Meals' } })],
    }),
  )
  expect(await screen.findByRole('button', { name: 'Account of Alpenbahn: 5821 Meals' })).toHaveFocus()
})

test('a rate and its VAT are corrected, and the other rates of the expense stay as they are', async () => {
  const { user, sent } = await open(all, {
    'PATCH /api/review/expenses/e-lunch': () => json({ ...lunch, version: 4, report: { ...lunch.report, version: 6 } }),
  })
  await grid()
  await user.click(button('VAT rate 2 of Restaurant Kornblume: 2.6%, on 12.00'))
  const rate = screen.getByRole('combobox', { name: 'VAT rate 2 of Restaurant Kornblume' })
  await within(rate).findByRole('option', { name: '3.8%' })
  // A choice made with the pointer needs no other key.
  await user.selectOptions(rate, 'No VAT')
  const kept = { account: null, vatAccount: null, recoveryPercent: null }
  const first = { vatRate: 810, gross: 4500, vat: 337, ...kept }
  await waitFor(() =>
    expect(sent('PATCH /api/review/expenses/e-lunch')).toEqual([
      { version: 3, lines: [first, { vatRate: 0, gross: 1200, ...kept }] },
    ]),
  )

  await waitFor(() => expect(button('VAT 2 of Restaurant Kornblume: 0.30')).not.toHaveAttribute('aria-busy'))
  await user.click(button('VAT 2 of Restaurant Kornblume: 0.30'))
  const field = screen.getByRole('textbox', { name: 'VAT 2 of Restaurant Kornblume, in CHF' })
  await user.clear(field)
  await user.type(field, '12.01{Enter}')
  expect(field).toHaveAccessibleDescription('Type an amount in CHF of at most 12.00.')
  expect(field).toBeInvalid()
  await user.clear(field)
  await user.type(field, '0.31{Enter}')
  await waitFor(() =>
    expect(sent('PATCH /api/review/expenses/e-lunch')[1]).toEqual({
      version: 4,
      lines: [first, { vatRate: 260, gross: 1200, vat: 31, ...kept }],
    }),
  )
})

test('a value that opens is heard with all that is seen in it', async () => {
  const half = lineOf(4500, 337, { booked: { ...lineOf(4500, 337).booked, percent: 50 } })
  const rest = lineOf(3900, 0, { position: 2, vatRate: 0 })
  await open(() => pageOf([{ ...train, lines: [half, rest] }]))
  expect(await screen.findByRole('button', { name: 'VAT 1 of Alpenbahn: 3.37, 50% recovered' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'VAT rate 1 of Alpenbahn: 8.1%, on 45.00' })).toBeInTheDocument()
})

test('a line that someone else changed is loaded again and not overwritten', async () => {
  let lines = all
  const { user, sent } = await open(() => lines(), {
    'PATCH /api/review/expenses/e-train': () => {
      lines = () => pageOf([{ ...train, version: 4, lines: [lineOf(8400, 213, { vatRate: 260 })] }, lunch, diner])
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  await grid()
  await user.click(button('VAT of Alpenbahn: 6.29'))
  await user.clear(screen.getByRole('textbox'))
  await user.keyboard('6.00{Enter}')
  expect(await screen.findByRole('button', { name: 'VAT of Alpenbahn: 2.13' })).toBeInTheDocument()
  expect(button('VAT rate of Alpenbahn: 2.6%')).toBeInTheDocument()
  expect(screen.getAllByText(/Someone else changed Alpenbahn/)).not.toHaveLength(0)
  expect(sent('PATCH /api/review/expenses/e-train')).toHaveLength(1)
})

test('the review does not end when a colleague changed another expense of the report', async () => {
  const versioned = (expense: Expense, version: number, more: object = {}) => ({
    ...{ ...expense, ...more },
    report: { ...expense.report, version },
  })
  let lines: () => object = all
  const { user, sent } = await open(() => lines(), {
    // Version 6 of the report is the change of a colleague to the lunch, which the answer says nothing of.
    'PATCH /api/review/expenses/e-train': () => {
      const saved = versioned(train, 7, { version: 4, lines: [lineOf(8400, 600)] })
      const [, further] = lunch.lines
      lines = () => pageOf([saved, versioned(lunch, 7, { version: 4, lines: [lineOf(4500, 111), further] }), diner])
      return json(saved)
    },
    'POST /api/review/complete': () => json({ results: [{ id: ZURICH.id, code: null, lines: [] }] }),
  })
  const table = await grid()
  await user.click(within(table).getByRole('checkbox', { name: 'Select Zurich client visit' }))
  await user.click(button('VAT of Alpenbahn: 6.29'))
  await user.clear(screen.getByRole('textbox'))
  await user.keyboard('6.00{Control>}{Enter}{/Control}')
  expect(await screen.findByRole('button', { name: 'VAT 1 of Restaurant Kornblume: 1.11' })).toBeInTheDocument()
  expect(button('VAT of Alpenbahn: 6.00')).toBeInTheDocument()
  expect(await screen.findAllByText(/Someone else changed Zurich client visit as well/)).not.toHaveLength(0)
  expect(sent('POST /api/review/complete')).toEqual([])

  // Now that it was seen, the review can end.
  await waitFor(() => expect(button('Mark as reviewed')).not.toHaveAttribute('aria-busy'))
  await user.click(button('Mark as reviewed'))
  await waitFor(() => expect(sent('POST /api/review/complete')).toEqual([{ reports: [{ id: ZURICH.id, version: 7 }] }]))
})

test('corrections of one report go one after the other, each on what the one before it left', async () => {
  const answers: ((response: Response) => void)[] = []
  const slow = () => new Promise<Response>((resolve) => answers.push(resolve))
  const { user, sent } = await open(all, {
    'PATCH /api/review/expenses/e-train': slow,
    'PATCH /api/review/expenses/e-lunch': slow,
  })
  await grid()
  button('VAT rate of Alpenbahn: 8.1%').focus()
  await user.keyboard('{Enter}')
  const rate = screen.getByRole('combobox', { name: 'VAT rate of Alpenbahn' })
  await within(rate).findByRole('option', { name: '2.6%' })
  fireEvent.change(rate, { target: { value: '260' } })
  // Nobody waits for the server before they type on.
  await user.keyboard('{Enter}{ArrowRight}{Enter}0.50{Enter}')
  expect(button('VAT of Alpenbahn: 6.29')).toHaveFocus()
  await user.click(button('VAT 2 of Restaurant Kornblume: 0.30'))
  await user.keyboard('0.31{Enter}')
  const kept = { account: null, vatAccount: null, recoveryPercent: null }
  const toTrain = 'PATCH /api/review/expenses/e-train'
  expect(sent(toTrain)).toEqual([{ version: 3, lines: [{ vatRate: 260, gross: 8400, ...kept }] }])

  const saved = (expense: Expense, version: number, report: number, line: object) =>
    json({ ...expense, version, report: { ...expense.report, version: report }, lines: [line] })
  answers[0]?.(saved(train, 4, 6, lineOf(8400, 213, { vatRate: 260 })))
  await waitFor(() =>
    expect(sent(toTrain)[1]).toEqual({ version: 4, lines: [{ vatRate: 260, gross: 8400, vat: 50, ...kept }] }),
  )
  expect(sent('PATCH /api/review/expenses/e-lunch')).toEqual([])
  answers[1]?.(saved(train, 5, 7, lineOf(8400, 50, { vatRate: 260 })))
  expect(await screen.findByRole('button', { name: 'VAT of Alpenbahn: 0.50' })).toBeInTheDocument()
  await waitFor(() => expect(sent('PATCH /api/review/expenses/e-lunch')).toHaveLength(1))
})

test('a field that is open takes the value of an answer, until something is typed', async () => {
  let answer: (response: Response) => void = () => {}
  const { user, sent } = await open(all, {
    'PATCH /api/review/expenses/e-train': () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      }),
  })
  await grid()
  button('VAT rate of Alpenbahn: 8.1%').focus()
  await user.keyboard('{Enter}')
  const rate = screen.getByRole('combobox', { name: 'VAT rate of Alpenbahn' })
  await within(rate).findByRole('option', { name: '2.6%' })
  fireEvent.change(rate, { target: { value: '260' } })
  await user.keyboard('{Enter}{ArrowRight}{Enter}')
  const field = screen.getByRole('textbox', { name: 'VAT of Alpenbahn, in CHF' })
  expect(field).toHaveValue('6.29')
  answer(
    json({
      ...{ ...train, version: 4, report: { ...train.report, version: 6 } },
      lines: [lineOf(8400, 213, { vatRate: 260 })],
    }),
  )
  await waitFor(() => expect(field).toHaveValue('2.13'))
  await user.keyboard('{Enter}')
  expect(button('VAT of Alpenbahn: 2.13')).toHaveFocus()
  expect(sent('PATCH /api/review/expenses/e-train')).toHaveLength(1)
})

test('what was typed after a correction that is refused is not sent, and the person is told', async () => {
  let refuse: () => void = () => {}
  const { user, sent } = await open(all, {
    'PATCH /api/review/expenses/e-train': () =>
      new Promise<Response>((resolve) => {
        refuse = () => resolve(json({ code: 'CHANGED_MEANWHILE' }, 409))
      }),
  })
  await grid()
  await user.click(button('VAT of Alpenbahn: 6.29'))
  await user.keyboard('6.00{Enter}')
  await user.click(button('VAT 2 of Restaurant Kornblume: 0.30'))
  await user.keyboard('0.31{Enter}')
  refuse()
  expect(await screen.findAllByText(/^What you entered next for Restaurant Kornblume was not sent/)).not.toHaveLength(0)
  expect(sent('PATCH /api/review/expenses/e-lunch')).toEqual([])
})

test('Ctrl+Enter ends the review of the ticked ones, and one that is refused stays with its reason', async () => {
  let lines = all
  const { user, sent } = await open(() => lines(), {
    'PATCH /api/review/expenses/e-train': () =>
      json({ ...train, version: 4, project: null, report: { ...train.report, version: 6 } }),
    'POST /api/review/complete': () => {
      lines = () => pageOf([diner])
      const problem = { expenseId: 'e-diner', position: 1, problems: ['ACCOUNT_MISSING'] }
      return json({
        results: [
          { id: ZURICH.id, code: null, lines: [] },
          { id: DINER.id, code: 'ACCOUNT_MISSING', lines: [problem] },
        ],
      })
    },
  })
  const table = await grid()
  await user.click(button('VAT of Alpenbahn: 6.29'))
  await user.clear(screen.getByRole('textbox'))
  // The change is saved first: the report has another version after it.
  await user.keyboard('6.30{Enter}')
  await user.click(within(table).getByRole('checkbox', { name: 'Select Zurich client visit' }))
  // The space bar ticks the report from any cell of a line.
  button('Lantern Street Diner').focus()
  await user.keyboard(' ')
  const bar = screen.getByRole('status', { name: 'Selected' })
  expect(bar).toHaveTextContent(/3 expenses.*VAT CHF.9\.96.*Total CHF.194\.49/)

  await user.keyboard('{Control>}{Enter}{/Control}')
  await waitFor(() => expect(screen.queryByText('Alpenbahn')).not.toBeInTheDocument())
  expect(sent('POST /api/review/complete')).toEqual([
    {
      reports: [
        { id: ZURICH.id, version: 6 },
        { id: DINER.id, version: 2 },
      ],
    },
  ])
  expect(within(table).getByRole('checkbox', { name: 'Select Lantern Street Diner' })).toBeChecked()
  expect(within(table).getByText(/An expense has no account/)).toBeInTheDocument()
  // The focus stays in the table, where the lines went away.
  expect(table).toContainElement(document.activeElement as HTMLElement)
})

test('the review does not end while something typed cannot be saved', async () => {
  const { user, sent } = await open(all)
  const table = await grid()
  await user.click(within(table).getByRole('checkbox', { name: 'Select Zurich client visit' }))
  await user.click(button('VAT of Alpenbahn: 6.29'))
  await user.clear(screen.getByRole('textbox'))
  await user.keyboard('six{Control>}{Enter}{/Control}')
  await user.click(button('Mark as reviewed'))
  expect(screen.getByRole('textbox', { name: 'VAT of Alpenbahn, in CHF' })).toHaveFocus()
  expect(sent('POST /api/review/complete')).toEqual([])
})

test('what has no account says so before the review ends', async () => {
  const without = lineOf(8400, 629, {
    booked: { ...lineOf(8400, 629).booked, account: null, accountName: null },
    problems: ['ACCOUNT_MISSING'],
  })
  await open(() => pageOf([{ ...train, category: { id: NO_ACCOUNT.id, name: 'Gifts' }, lines: [without] }]))
  await grid()
  expect(button('Account of Alpenbahn: Gifts, no account')).toBeInTheDocument()
})

/** A report that no page holds whole. */
const LONG = { ...ZURICH, whole: { expenses: 3, amount: 21_000 } }
const [first, second, third] = ['Alpenbahn', 'Hotel Seeblume', 'Taxi Limmat'].map((name, index) =>
  expenseOf(`e-${index}`, name, LONG, 7000, { spentOn: `2026-03-0${index + 1}` }),
) as [Expense, Expense, Expense]

/** The first page ends inside the report, and the second one holds the rest of it and another one. */
const inTwoPages = ({ before, limit }: Record<string, string>) => {
  if (before === undefined) return pageOf([first, second], 'after-two', 60)
  return limit === '1' ? pageOf([third], 'x', 60) : pageOf([third, diner], null, 60)
}

test('a page holds 50 lines, and the keyboard goes on with the first line of the next one', async () => {
  const { user, asked } = await open(inTwoPages)
  const table = await grid()
  expect(within(table).getByText('This report goes on on the next page.')).toBeInTheDocument()
  button('Next page').focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('This report starts on the page before.')).toBeInTheDocument()
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
  expect(asked.at(-1)).toEqual({ state: 'approved', limit: '50', before: 'after-two' })
  expect(button('Next page')).toBeDisabled()
  expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('checkbox', { name: 'Select Zurich client visit' })).toHaveFocus()
  button('Previous page').focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('Alpenbahn')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus()
})

test('when the next page could not be asked for, the page says that it does not know where the rest is', async () => {
  await open(inTwoPages, {
    'GET /api/review': (_body, request) => {
      const query = queryOf(request)
      if (query.limit === '1') return json({ code: 'UNKNOWN' }, 500)
      return json(inTwoPages(query))
    },
  })
  const table = within(await grid())
  expect(table.getByText(/^Reimbear could not look for the rest of this report/)).toBeInTheDocument()
  expect(table.queryByText('This report goes on on the next page.')).not.toBeInTheDocument()
})

test('a report that is cut in two counts as a whole, and its review ends once all of it was seen', async () => {
  const { user, sent } = await open(inTwoPages, {
    'POST /api/review/complete': () => json({ results: [{ id: LONG.id, code: null, lines: [] }] }),
  })
  const tick = () => screen.getByRole('checkbox', { name: 'Select Zurich client visit' })
  const table = await grid()
  expect(within(table).getAllByRole('row')[1]).toHaveTextContent(/210\.00/)
  expect(within(table).getByText(/^Shown here: 2 of 3 expenses\./)).toBeInTheDocument()
  await user.click(tick())
  expect(screen.getByRole('status', { name: 'Selected' })).toHaveTextContent(
    /3 expenses.*VAT on this page CHF.12\.58.*Total CHF.210\.00/,
  )
  await user.click(button('Send back'))
  expect(within(screen.getByRole('dialog')).getByText(/Luc Morel, CHF.210\.00/)).toBeInTheDocument()
  await user.click(button('Cancel'))
  await user.click(button('Mark as reviewed'))
  expect(await screen.findByText(/^You have not seen all of its expenses/)).toBeInTheDocument()
  expect(sent('POST /api/review/complete')).toEqual([])

  await user.click(button('Next page'))
  await screen.findByText('Taxi Limmat')
  await user.click(tick())
  await user.click(button('Mark as reviewed'))
  await waitFor(() => expect(sent('POST /api/review/complete')).toEqual([{ reports: [{ id: LONG.id, version: 5 }] }]))
})

test('what was seen on another page counts no more once someone else changed the report', async () => {
  const { user, sent } = await open((query) => {
    if (query.before === undefined) return inTwoPages(query)
    return pageOf([{ ...third, report: { ...third.report, version: 6 } }, diner], null, 60)
  })
  await grid()
  await user.click(button('Next page'))
  await screen.findByText('Taxi Limmat')
  await user.click(screen.getByRole('checkbox', { name: 'Select Zurich client visit' }))
  await user.click(button('Mark as reviewed'))
  expect(await screen.findByText(/^You have not seen all of its expenses/)).toBeInTheDocument()
  expect(sent('POST /api/review/complete')).toEqual([])
})

test('what was changed by hand shows both values beside its field, and can be marked as checked', async () => {
  const { user } = await open(all)
  await grid()
  expect(button('To check 1')).toBeInTheDocument()
  await user.click(button('Restaurant Kornblume'))
  const dialog = within(screen.getByRole('dialog', { name: 'Restaurant Kornblume' }))
  const total = dialog.getByText('Total').parentElement
  expect(total).toHaveTextContent(/CHF.57\.00.*Changed by hand.*Read on the receipt: 48\.00/)
  expect(dialog.getByText('Two guests')).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(dialog.getByRole('button', { name: 'Mark as checked' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(button('Restaurant Kornblume')).toHaveFocus()
  expect(button('To check 0')).toBeInTheDocument()
  expect(screen.getByText('Checked by you')).toBeInTheDocument()
})

test('above a limit of the policy, accounting reads by how much, and what the person said', async () => {
  const hotel = expenseOf('e-hotel', 'Hotel Seeblick', DINER, 25_800, {
    findings: [{ ...ABOVE_IN_ZURICH, explanation: 'Trade fair week.' }],
  })
  const unchecked = expenseOf('e-krone', 'Hotel Krone', ZURICH, 20_500, {
    policy: {
      currency: 'CHF',
      amounts: [{ rule: 'hotels', level: 'warn', category: null, missing: ['nights'], allowed: [], above: null }],
      booking: null,
    },
  })
  const { user } = await open(() => pageOf([hotel, unchecked]))
  const table = await grid()
  expect(table).toHaveTextContent(/Above the limit: CHF.38/)
  await user.click(button('Hotel Seeblick'))
  const details = screen.getByRole('dialog', { name: 'Hotel Seeblick' })
  expect(details).toHaveTextContent(/CHF.38\.00 above the limit \(17%\)\. It comes to CHF.258\.00/)
  expect(details).toHaveTextContent('Trade fair week.')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.keyboard('{Escape}')
  // It is no finding: nothing on the line asks to check it.
  expect(button('To check 1')).toBeInTheDocument()
  await user.click(button('Hotel Krone'))
  expect(screen.getByRole('dialog', { name: 'Hotel Krone' })).toHaveTextContent(
    'Not checked: the number of nights is missing',
  )
})

test('a trip whose distance was changed says both distances in kilometres, in its line and in its details', async () => {
  const finding = { level: 'warn', rule: null, otherExpenseId: null, explanation: null }
  const fields = [{ field: 'distance', read: '97000', sent: '120500' }]
  const way = (from: string, to: string, metres: number) => ({
    ...{ kind: 'mileage', merchant: null, trip: { from, to, metres }, taxes: [] },
    lines: [lineOf(5700, 0, { vatRate: 0 })],
  })
  const drives = [
    expenseOf('e-drive', '', ZURICH, 5700, {
      ...way('Zurich', 'Winterthur', 120_500),
      findings: [{ ...finding, kind: 'distance-changed', detail: { fields } }],
    }),
    expenseOf('e-other', '', ZURICH, 5700, {
      ...way('Bern', 'Thun', 30_000),
      findings: [{ ...finding, kind: 'distance-not-measured' }],
    }),
  ]
  const { user } = await open(() => pageOf(drives))
  await grid()
  expect(button('To check 2')).toBeInTheDocument()
  expect(button(/^Distance changed: Distance 120\.5.km instead of 97.km$/)).toBeInTheDocument()
  expect(button(/^Distance not measured$/)).toBeInTheDocument()
  await user.click(button('Mileage, Zurich – Winterthur'))
  const dialog = within(screen.getByRole('dialog', { name: 'Mileage, Zurich – Winterthur' }))
  expect(dialog.getByText('Distance').parentElement).toHaveTextContent(/120\.5.km.*Distance changed.*Measured: 97.km$/)
})

test('a trip that was sent in miles says both distances in miles, in its line and in its details', async () => {
  const finding = { level: 'warn', rule: null, otherExpenseId: null, explanation: null }
  const fields = [{ field: 'distance', read: '202600', sent: '209215' }]
  const drive = expenseOf('e-drive', '', ZURICH, 5700, {
    ...{ kind: 'mileage', merchant: null, taxes: [], lines: [lineOf(5700, 0, { vatRate: 0 })] },
    trip: { from: 'Albany', to: 'Buffalo', metres: 209_215, hundredthsOfMile: 13_000 },
    findings: [{ ...finding, kind: 'distance-changed', detail: { fields } }],
  })
  const { user } = await open(() => pageOf([drive]))
  await grid()
  expect(button(/^Distance changed: Distance 130.mi instead of 125\.89.mi$/)).toBeInTheDocument()
  await user.click(button('Mileage, Albany – Buffalo'))
  const dialog = within(screen.getByRole('dialog', { name: 'Mileage, Albany – Buffalo' }))
  expect(dialog.getByText('Distance').parentElement).toHaveTextContent(
    /130.mi.*Distance changed.*Measured: 125\.89.mi$/,
  )
})

test('a fact for the policy that was changed or taken out is said in words', async () => {
  const fields = [
    { field: 'meal', read: 'lunch', sent: 'dinner' },
    { field: 'city', read: 'Zurich', sent: '' },
  ]
  const finding = { kind: 'differs-from-reading', level: 'warn', rule: null, otherExpenseId: null, explanation: null }
  const meal = expenseOf('e-meal', 'Kantine West', ZURICH, 5700, { findings: [{ ...finding, detail: { fields } }] })
  const { user } = await open(() => pageOf([meal]))
  await grid()
  expect(button('Changed by hand: Meal Dinner instead of Lunch, City left empty instead of Zurich')).toBeInTheDocument()
  await user.click(button('Kantine West'))
  const dialog = within(screen.getByRole('dialog', { name: 'Kantine West' }))
  expect(dialog.getByText('Meal').parentElement).toHaveTextContent(/Dinner.*Read on the receipt: Lunch$/)
  expect(dialog.getByText('City').parentElement).toHaveTextContent(/left empty.*Read on the receipt: Zurich$/)
})

test('both values of a changed field are read in the line, at a press and by the keyboard', async () => {
  const { user } = await open(all)
  await grid()
  const found = button(/^Above the limit.*Changed by hand: Total 57\.00 instead of 48\.00$/)
  expect(found).toHaveAttribute('aria-expanded', 'false')
  await user.click(found)
  expect(found).toHaveAttribute('aria-expanded', 'true')
  await user.click(found)
  expect(found).toHaveAttribute('aria-expanded', 'false')

  button('Restaurant Kornblume').focus()
  await user.keyboard('{ArrowRight}')
  expect(found).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(found).toHaveAttribute('aria-expanded', 'true')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  // What was looked at says so in short, and still tells all of it.
  await user.keyboard('c')
  expect(button(/^Checked by you.*Total 57\.00 instead of 48\.00$/)).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(button('Checked by you')).toHaveFocus()
})

test.each(['c', 'dialog'])('the last line to check leaves the focus near the table (%s)', async (way) => {
  const { user } = await open(all)
  await grid()
  await user.click(button('To check 1'))
  button('Restaurant Kornblume').focus()
  await user.keyboard(way === 'c' ? 'c' : '{Enter}')
  if (way === 'dialog') {
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as checked' }))
  }
  expect(screen.queryByRole('grid')).not.toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Expenses to review, by report' })).toHaveFocus()
  await user.tab()
  expect(button('All 3')).toHaveFocus()
})

test('the project is chosen beside the other details', async () => {
  const { user, sent } = await open(all, {
    'PATCH /api/review/expenses/e-train': () =>
      json({ ...train, version: 4, project: { id: 'p-fair', name: 'Trade fair' } }),
  })
  await grid()
  await user.click(button('Alpenbahn'))
  const project = within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Project' })
  await user.selectOptions(project, 'Trade fair')
  expect(sent('PATCH /api/review/expenses/e-train')).toEqual([{ version: 3, projectId: 'p-fair' }])
  await waitFor(() => expect(project).toHaveValue('p-fair'))
})

test('a report goes back whole, with a reason', async () => {
  let lines = all
  const { user, sent } = await open(() => lines(), {
    'POST /api/review/r-zurich/return': () => {
      lines = () => pageOf([diner])
      return json({ state: 'draft', version: 6 })
    },
  })
  const table = await grid()
  expect(button('Send back')).toBeDisabled()
  await user.click(within(table).getByRole('checkbox', { name: 'Select Zurich client visit' }))
  await user.click(button('Send back'))
  const dialog = within(screen.getByRole('dialog', { name: 'Send this report back?' }))
  expect(dialog.getByRole('button', { name: 'Send back' })).toBeDisabled()
  await user.type(dialog.getByRole('textbox', { name: 'Reason' }), 'The lunch was private.')
  await user.click(dialog.getByRole('button', { name: 'Send back' }))
  await waitFor(() => expect(screen.queryByText('Alpenbahn')).not.toBeInTheDocument())
  expect(sent('POST /api/review/r-zurich/return')).toEqual([{ version: 5, reason: 'The lunch was private.' }])
  expect(screen.getAllByText('Luc Morel can read your reason.')).not.toHaveLength(0)
  await waitFor(() => expect(table).toContainElement(document.activeElement as HTMLElement))
})

test('a reversal asks for a reason, says what it does and is made once', async () => {
  const booked = { ...ZURICH, state: 'reviewed', whole: { expenses: 1, amount: 8400 } }
  const reversal = { ...booked, id: 'r-back', reversesId: 'r-other' }
  const taxi = expenseOf('e-back', 'Taxi', reversal, -2000)
  let isLost = true
  let isDone = false
  const { user, sent, asked } = await open(
    ({ state }) => {
      if (state !== 'reviewed') return pageOf([])
      const back = expenseOf('e-new', 'Alpenbahn, back', { ...reversal, id: 'r-new', reversesId: ZURICH.id }, -8400)
      return pageOf([
        ...(isDone ? [back] : []),
        taxi,
        expenseOf('e-train', 'Alpenbahn', { ...booked, reversed: isDone }, 8400),
      ])
    },
    {
      'POST /api/review/r-zurich/reverse': () => {
        isDone = !isLost
        if (!isLost) return json({ reportId: 'r-new' }, 201)
        isLost = false
        throw new TypeError('The connection is lost')
      },
    },
    '/review?state=reviewed',
  )
  const table = within(await screen.findByRole('grid', { name: 'Reviewed expenses, by report' }))
  expect(asked).toContainEqual({ state: 'reviewed', limit: '50' })
  // Nothing is changed any more, and a reversal has no reversal.
  expect(table.queryByRole('button', { name: /^Account of/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).not.toBeInTheDocument()
  const [reverse, ...others] = screen.getAllByRole('button', { name: /^Reverse/ })
  expect(others).toEqual([])
  await user.click(reverse as HTMLElement)
  const dialog = within(screen.getByRole('dialog', { name: 'Reverse this report?' }))
  expect(dialog.getByText(/A new entry takes back CHF.84\.00/)).toBeInTheDocument()
  await user.type(dialog.getByRole('textbox', { name: 'Reason' }), 'Paid by card of the company.')
  await user.click(dialog.getByRole('button', { name: 'Reverse' }))
  expect(await dialog.findByText(/^Something went wrong/)).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Reverse' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  const [first, second] = sent('POST /api/review/r-zurich/reverse')
  expect(first).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), reason: 'Paid by card of the company.' })
  // The first one may have arrived: the same id cannot make a second reversal.
  expect(second).toEqual(first)
  // What was reversed cannot be reversed again, and its button takes the focus with it no further than its line.
  expect(await table.findByText('Alpenbahn, back')).toBeInTheDocument()
  expect(table.queryByRole('button', { name: /^Reverse/ })).not.toBeInTheDocument()
  expect(table.getAllByRole('link', { name: 'Zurich client visit' }).at(-1)).toHaveFocus()
})

test('what was reversed has no button for it, although the reversal is not on the page', async () => {
  const booked = (id: string, title: string, reversed: boolean) => {
    const report = { ...ZURICH, id, title, state: 'exported', reversed, whole: { expenses: 1, amount: 8400 } }
    return expenseOf(`e-${id}`, `Train of ${title}`, report, 8400)
  }
  await open(
    ({ state }) =>
      pageOf(state === 'exported' ? [booked('r-one', 'Basel', true), booked('r-two', 'Geneva', false)] : []),
    {},
    '/review?state=exported',
  )
  await screen.findByRole('grid')
  expect(screen.getAllByRole('button', { name: /^Reverse/ }).map((each) => each.textContent)).toEqual([
    'Reverse: Geneva',
  ])
})

test('with a period, a reversal names the amount of the whole report', async () => {
  const booked = { ...ZURICH, state: 'reviewed', whole: { expenses: 2, amount: 100_000 } }
  const { user, asked } = await open(
    ({ state }) => (state === 'reviewed' ? pageOf([expenseOf('e-train', 'Alpenbahn', booked, 10_000)]) : pageOf([])),
    {},
    '/review?state=reviewed',
  )
  await screen.findByRole('grid')
  const period = screen.getByRole('combobox', { name: 'Period' })
  await user.selectOptions(period, within(period).getAllByRole('option')[1] as HTMLElement)
  expect(await screen.findByText(/^Shown here: 1 of 2 expenses.*not of the chosen period/)).toBeInTheDocument()
  expect(asked.at(-1)).toMatchObject({ from: expect.any(String), to: expect.any(String) })
  expect(within(screen.getByRole('grid')).getAllByRole('row')[1]).toHaveTextContent(/1,000\.00/)
  await user.click(button(/^Reverse/))
  expect(within(screen.getByRole('dialog')).getByText(/A new entry takes back CHF.1,000\.00/)).toBeInTheDocument()
})

test('the comments of an expense stand under its line and take new ones', async () => {
  const comment = (id: string, name: string, body: string) => ({
    ...{ id, body, expenseId: 'e-train', createdAt: '2026-03-12T10:00:00.000Z' },
    by: { userId: `u-${name}`, name },
  })
  const { user, sent } = await open(all, {
    'GET /api/reports/r-zurich': () =>
      json({ expenses: [{ id: 'e-train', comments: [comment('1', 'Luc Morel', 'The early one was full.')] }] }),
    'POST /api/reports/r-zurich/comments': (body) =>
      json(comment('2', 'Jonas Weber', (body as { body: string }).body), 201),
  })
  await grid()
  await user.click(button('Comments on Alpenbahn'))
  const thread = within(await screen.findByRole('region', { name: 'Comments on Alpenbahn' }))
  expect(await thread.findByText('The early one was full.')).toBeInTheDocument()
  await user.type(thread.getByRole('textbox', { name: 'Write about Alpenbahn' }), 'Thank you.')
  await user.tab()
  expect(thread.getByRole('button', { name: 'Send comment' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(await thread.findByText('Thank you.')).toBeInTheDocument()
  expect(thread.getByRole('textbox')).toHaveValue('')
  expect(thread.getByRole('textbox')).toHaveFocus()
  expect(sent('POST /api/reports/r-zurich/comments')).toEqual([{ body: 'Thank you.', expenseId: 'e-train' }])
  // The arrows belong to the text while it is written.
  await user.keyboard('a{ArrowUp}')
  expect(thread.getByRole('textbox')).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(button('Comments on Alpenbahn')).toHaveFocus()
})

test('nothing left says what is ready for the accounting software', async () => {
  await open(({ state }) => (state === 'reviewed' ? pageOf([train], null, 12) : pageOf([])))
  expect(await screen.findByRole('heading', { name: 'Everything is reviewed' })).toBeInTheDocument()
  expect(await screen.findByText(/12 expenses are ready.*CHF.84\.00 in total/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Go to the exports' })).toHaveAttribute('href', '/exports')
})

test('a failure says so and asks again', async () => {
  let works = false
  const { user } = await open(all, {
    'GET /api/review': (_body, request) => (works || isCount(request) ? json(all()) : json({ code: 'UNKNOWN' }, 500)),
  })
  const again = await screen.findByRole('button', { name: 'Try again' })
  works = true
  await user.click(again)
  expect(await grid()).toBeInTheDocument()
})

test('what the corrections need and could not be loaded is named, and is asked for again', async () => {
  let works = false
  const { user } = await open(all, {
    'GET /api/categories': () =>
      works ? json({ categories: [TRAVEL, MEALS].map(categoryOf) }) : json({ code: 'UNKNOWN' }, 500),
  })
  await grid()
  const alert = (await screen.findByText(/^The accounts could not be loaded/)).closest('[role="alert"]')
  expect(alert).toHaveTextContent(/Something went wrong/)
  expect(alert).not.toHaveTextContent(/The projects/)
  // The account that is there is still named by its field.
  await user.click(button('Account of Alpenbahn: 5820 Travel'))
  expect(screen.getByRole('combobox', { name: 'Account of Alpenbahn' })).toHaveDisplayValue('5820 Travel')
  await user.keyboard('{Escape}')
  works = true
  await user.click(button('Try again'))
  await waitFor(() => expect(screen.queryByText(/^The accounts could not be loaded/)).not.toBeInTheDocument())
  expect(document.body).not.toHaveFocus()
  await user.click(button('Account of Alpenbahn: 5820 Travel'))
  expect(screen.getByRole('option', { name: '5821 Meals' })).toBeInTheDocument()
})

test('how many entries there are is written as a company of Switzerland writes it, in German', async () => {
  await open(() => pageOf([train], null, 1200), {
    'GET /api/companies/current': () => json({ country: 'CH', currency: 'CHF' }),
    'GET /api/review': () => json(pageOf([train], null, 1200)),
    'GET /api/session': () =>
      json({
        user: { id: 'u-jonas', name: 'Jonas Weber', email: 'jonas@acme.test', locale: 'de' },
        ...{ method: 'password+totp', next: null, ssoCompanyId: null },
      }),
  })
  expect(await screen.findByRole('button', { name: 'Alle 1’200' })).toBeVisible()
  // The menu says it too.
  expect(await screen.findByRole('link', { name: /^Prüfung 1’200/ })).toBeVisible()
})

test('what was sent as printed has no known rate until accounting enters one, and is never called "No tax"', async () => {
  const settings = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo', taxMode: 'rates' }
  const atHome = { country: 'JP', currency: 'JPY', currencyDigits: 0 }
  const line = (gross: number, more: object = {}) => lineOf(gross, 0, { vatRate: 0, ...more })
  const before = { id: 'r-before', title: 'Kyoto', version: 2 }
  const asPrinted = (expense: Expense) => ({ ...expense, report: { ...expense.report, sentAsPrinted: true } })
  const noodles = asPrinted(expenseOf('e-noodles', 'Noodles', before, 1100, { ...atHome, lines: [line(1100)] }))
  const trip = { from: 'Kyoto', to: 'Nara', metres: 42_000 }
  const drive = { ...atHome, country: null, kind: 'mileage', trip, lines: [line(900)] }
  const inParts = [line(1000, { vatRate: 800 }), line(200, { position: 2 })]
  const expenses = [
    noodles,
    asPrinted(expenseOf('e-drive', 'Drive', before, 900, drive)),
    asPrinted(expenseOf('e-parts', 'In parts', before, 1200, { ...atHome, lines: inParts })),
    expenseOf('e-after', 'Stamps', { id: 'r-after', title: 'Post', version: 2 }, 500, {
      ...atHome,
      lines: [line(500)],
    }),
  ]
  const corrected = { ...noodles, version: 4, lines: [lineOf(1100, 100, { vatRate: 1000 })] }
  const { user } = await open(() => pageOf(expenses), {
    'GET /api/companies/current': () => json(settings),
    'GET /api/accounting-settings': () => json(settings),
    'GET /api/vat-rates': () => json({ country: null, own: [{ rate: 1000 }, { rate: 800 }], ownOnOtherDays: [] }),
    'PATCH /api/review/expenses/e-noodles': () => json(corrected),
  })
  await grid()
  const rateOf = (id: string, position = 1) =>
    document.querySelector(`[data-row="${id}:${position}"] [data-stop="rate"]`)?.textContent
  await waitFor(() => expect(rateOf('e-noodles')).toMatch(/^Not known/))
  // A trip has no tax, a line beside one with a rate has an answer, and so has what was sent by rate.
  expect(rateOf('e-drive')).toMatch(/^No tax/)
  expect(rateOf('e-parts', 2)).toMatch(/^No tax/)
  expect(rateOf('e-after')).toMatch(/^No tax/)

  await user.click(button('Tax rate of Noodles: Not known'))
  const choice = screen.getByRole('combobox', { name: 'Tax rate of Noodles' })
  await waitFor(() => expect(within(choice).getByRole('option', { name: '10%' })).toBeInTheDocument())
  expect(within(choice).getByRole('option', { name: 'Not known' })).toBeInTheDocument()
  expect(within(choice).queryByRole('option', { name: 'No tax' })).not.toBeInTheDocument()
  await user.selectOptions(choice, '10%')
  await waitFor(() => expect(rateOf('e-noodles')).toMatch(/^10%/))
})

test('the reversal of what was sent as printed has no known rate either, and that of a trip has no tax', async () => {
  const settings = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo', taxMode: 'rates' }
  const before = { id: 'r-before', title: 'Kyoto', version: 2, state: 'reviewed', reversed: true }
  const back = { ...before, id: 'r-back', reversed: false, reversesId: 'r-before' }
  const trip = { from: 'Kyoto', to: 'Nara', metres: 42_000 }
  const row = (id: string, report: Report, gross: number, more: object) => {
    const expense = expenseOf(id, id, report, gross, {
      ...{ country: 'JP', currency: 'JPY', currencyDigits: 0, lines: [lineOf(gross, 0, { vatRate: 0 })] },
      ...more,
    })
    return { ...expense, report: { ...expense.report, sentAsPrinted: true } }
  }
  const expenses = [
    row('noodles', before, 1100, {}),
    row('drive', before, 900, { kind: 'mileage', country: null, trip }),
    row('noodles-back', back, -1100, { kind: 'reversal' }),
    row('drive-back', back, -900, { kind: 'reversal', country: null, trip }),
    row('mixed-back', back, -1200, {
      kind: 'reversal',
      lines: [lineOf(-1000, -74, { vatRate: 800 }), lineOf(-200, 0, { position: 2, vatRate: 0 })],
    }),
  ]
  await open(
    ({ state }) => pageOf(state === 'reviewed' ? expenses : []),
    {
      'GET /api/companies/current': () => json(settings),
      'GET /api/accounting-settings': () => json(settings),
      'GET /api/vat-rates': () => json({ country: null, own: [{ rate: 1000 }], ownOnOtherDays: [] }),
    },
    '/review?state=reviewed',
  )
  await screen.findByRole('grid')
  const rateOf = (id: string, position = 1) =>
    document.querySelector(`[data-row="${id}:${position}"] [data-stop="rate"]`)?.textContent
  await waitFor(() => expect(rateOf('noodles')).toMatch(/^Not known/))
  expect(rateOf('noodles-back')).toMatch(/^Not known/)
  expect(rateOf('drive')).toMatch(/^No tax/)
  expect(rateOf('drive-back')).toMatch(/^No tax/)
  expect(rateOf('mixed-back', 2)).toMatch(/^No tax/)
})

describe('a VAT in dinars that can mean two amounts', () => {
  const souk = expenseOf('e-souk', 'Souk Books', DINER, 5_000_000, {
    ...{ currency: 'KWD', companyAmount: 1_500_000 },
    lines: [lineOf(5_000_000, 12_500, { vatRate: 500 })],
  })
  const PATCH = 'PATCH /api/review/expenses/e-souk'
  const opened = async () => {
    const app = await open(() => pageOf([souk]), { [PATCH]: () => json(souk) })
    await grid()
    // What the page wrote itself is not asked about.
    await app.user.click(button(/^VAT of Souk Books/))
    expect(screen.queryByRole('group', { name: 'Which amount do you mean?' })).not.toBeInTheDocument()
    const field = screen.getByRole('textbox', { name: 'VAT of Souk Books, in KWD' })
    expect(field).toHaveValue('12.500')
    return { ...app, field }
  }
  const saved = (sent: (key: string) => unknown[]) => sent(PATCH).map((body) => (body as typeof souk).lines[0]?.vat)

  test('is asked about, and answered with the keyboard', async () => {
    const { user, sent, field } = await opened()
    await user.clear(field)
    await user.type(field, '1,284{Enter}')
    expect(screen.getByRole('button', { name: /^KWD\s1\.284$/ })).toHaveFocus()
    expect(saved(sent)).toEqual([])
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
    await user.tab()
    await user.keyboard(' ')
    await waitFor(() => expect(saved(sent)).toEqual([1_284_000]))
    expect(button(/^VAT of Souk Books/)).toHaveFocus()
  })

  test('is asked about with the pointer, and nothing is saved by going elsewhere', async () => {
    const { user, sent, field } = await opened()
    await user.clear(field)
    await user.type(field, '1,284')
    await user.click(screen.getByRole('heading', { level: 1 }))
    expect(field).toHaveAccessibleDescription(/“1,284” can be read as two amounts/)
    expect(saved(sent)).toEqual([])
    await user.click(screen.getByRole('button', { name: /^KWD\s1\.284$/ }))
    await waitFor(() => expect(saved(sent)).toEqual([1_284]))
  })

  test('is left as it was with Escape, also from an answer', async () => {
    const { user, sent, field } = await opened()
    await user.clear(field)
    await user.type(field, '1,284{Enter}')
    await user.keyboard('{Escape}')
    expect(button(/^VAT of Souk Books/)).toHaveFocus()
    expect(saved(sent)).toEqual([])
  })

  test('is too high when the larger one is chosen and passes the amount', async () => {
    const { user, sent, field } = await opened()
    await user.clear(field)
    await user.type(field, '12,500')
    await user.click(screen.getByRole('button', { name: /^KWD\s12,500\.000$/ }))
    expect(field).toHaveValue('12500.000')
    expect(field).toHaveAccessibleDescription('Type an amount in KWD of at most 5,000.000.')
    expect(saved(sent)).toEqual([])
  })
})
