import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ABOVE_IN_ZURICH, ACME_POLICY, ZURICH as CITY, judgedBy, policyWith } from '../../../../test/acme-policy.ts'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import type { ExpensePolicy } from '../../../expenses/policy/answer.ts'
import { applyLanguage } from '../../../i18n/index.ts'
import type { SentExpense, Waiting } from './reports.ts'
import { answersFor, BERN, bern, DINER, diner, expenseOf, TRAM, waiting, whole, ZURICH } from './testReports.ts'

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-20T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

/** What whoever approves gets: a sum without what is in it. */
const withoutParts = (policy: ExpensePolicy | null): ExpensePolicy | null =>
  policy && {
    ...policy,
    amounts: policy.amounts.map(({ allowed, ...answer }) => ({
      ...answer,
      allowed: allowed.map(({ parts: _, ...limit }) => limit),
    })),
  }

/** An expense that was sent, with what the policy said of it then. */
function sentOf(
  kind: string,
  change: Partial<SentExpense>,
  sheet = ACME_POLICY,
  before: Parameters<typeof judgedBy>[3] = [],
) {
  const expense = expenseOf({ categoryId: 'hotels', merchant: 'Hotel Seeblick', ...change })
  return { ...expense, policy: withoutParts(judgedBy(sheet, expense, kind, before)) }
}
const NIGHT = { city: 'Zurich', cityId: CITY, nights: 1, amount: 25_800, companyAmount: 25_800 } as const
const above = (explanation: string | null) =>
  sentOf('hotel', { ...NIGHT, findings: [{ ...ABOVE_IN_ZURICH, explanation }] })

const hotel = waiting({
  ...{ id: DINER, title: 'Hotel Seeblick', single: true, count: 1, total: 25_800, flagged: true },
  findings: [{ kind: 'policy-amount', level: 'warn', count: 1 }],
})

function open(entry: Waiting, expenses: SentExpense[], answers: Parameters<typeof mockApi>[0] = {}) {
  const queue = { reports: [entry, bern] }
  const { calls } = mockApi({
    ...answersFor(() => queue.reports),
    [`GET /api/reports/${entry.id}`]: () => json(whole(entry, { expenses })),
    ...answers,
  })
  renderApp(`/approvals?report=${entry.id}`)
  const sent = (key: string) => calls.filter((call) => call.key === key).map(({ body }) => body)
  const leave = () => {
    queue.reports = [bern]
  }
  return { user: userEvent.setup(), sent, leave }
}
const slip = () => screen.findByRole('region', { name: 'The limit and this expense' })

test('what is above a limit is worked out, with the words of whoever spent it', async () => {
  open(hotel, [above('Trade fair week.')])
  const paper = await slip()
  expect(within(paper).getByRole('heading', { level: 3 })).toHaveTextContent(/^CHF\s38\.00 above the limit \(17%\)$/)
  expect(paper).toHaveTextContent(/Paid for 1 night 258\.00/)
  expect(paper).toHaveTextContent(/Limit for a night in Zurich220\.00/)
  expect(within(paper).getByRole('figure')).toHaveTextContent('Luc says“Trade fair week.”')
  // It is said once, and nothing is asked that is answered.
  expect(screen.queryByText('To check')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Ask Luc/ })).not.toBeInTheDocument()
  const facts = screen.getByRole('main')
  expect(facts).toHaveTextContent(/City\s*Zurich/)
  expect(facts).toHaveTextContent(/Nights\s*1/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('without a reason that is said, and the question sends the expense back', async () => {
  const key = `POST /api/approvals/${DINER}/ask-correction`
  let isDown = true
  const { user, sent, leave } = open(hotel, [above(null)], {
    [key]: () => {
      if (isDown) return json({ code: 'UNKNOWN' }, 500)
      leave()
      return json({ id: DINER, state: 'draft', level: 1, version: 9 })
    },
  })
  const paper = within(await slip())
  expect(paper.getByText('Luc gave no reason')).toBeInTheDocument()
  await user.click(paper.getByRole('button', { name: 'Ask Luc why' }))
  const question = paper.getByLabelText('Your question to Luc')
  expect(question).toHaveFocus()
  expect(question).toHaveValue('Why did this hotel cost more than the limit?')
  // What the press does is said before it.
  expect(question).toHaveAccessibleDescription('The expense goes back to Luc, who changes it and sends it again.')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  await user.click(paper.getByRole('button', { name: 'Send question' }))
  expect(await screen.findByText(/Something went wrong/)).toBeInTheDocument()
  expect(question).toHaveValue('Why did this hotel cost more than the limit?')
  isDown = false
  await user.click(paper.getByRole('button', { name: 'Send question' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Bern customer day' })).toBeInTheDocument()
  expect(sent(key).at(-1)).toEqual({ version: 3, reason: 'Why did this hotel cost more than the limit?' })
})

test('a day shows its sum, and not the other meals', async () => {
  const breakfast = {
    ...{ id: 'b', name: 'Café Central', subject: 'meal' as const, category: 'meals', spentOn: '2026-03-09' },
    ...{ meal: 'breakfast' as const, people: 1, nights: null, city: null, cityId: null, country: 'CH' },
    companyAmount: 4_600,
  }
  const dinner = sentOf(
    'meal',
    { merchant: 'Riccio', categoryId: 'meals', meal: 'dinner', people: 1, amount: 4_300, companyAmount: 4_300 },
    ACME_POLICY,
    [breakfast],
  )
  open(hotel, [dinner])
  const paper = await slip()
  expect(within(paper).getByRole('heading')).toHaveTextContent(/^CHF\s9\.00 above the limit for a day \(11%\)$/)
  expect(
    within(paper)
      .getAllByRole('row')
      .map(({ textContent }) => textContent),
  ).toEqual([...['The whole day 89.00', 'Limit for a day80.00']])
  expect(document.body).not.toHaveTextContent('Café Central')
})

test('within the policy is said in passing', async () => {
  open({ ...hotel, findings: [], flagged: false }, [
    sentOf('hotel', { ...NIGHT, amount: 20_500, companyAmount: 20_500 }),
  ])
  expect(await screen.findByText('Within the policy')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'The limit and this expense' })).not.toBeInTheDocument()
})

test.each(['receipt-required', 'max-delay', 'duplicate'] as const)(
  'an expense that breaks another rule of the company is not called within the policy (%s)',
  async (kind) => {
    const found = { kind, level: 'warn' as const, rule: null, otherExpenseId: null, explanation: null }
    open(hotel, [sentOf('hotel', { ...NIGHT, amount: 20_500, companyAmount: 20_500, findings: [found] })])
    expect(await screen.findByText('To check')).toBeInTheDocument()
    expect(screen.queryByText('Within the policy')).not.toBeInTheDocument()
  },
)

test('in a report, the question says which expense it is about', async () => {
  const key = `POST /api/approvals/${ZURICH}/ask-correction`
  const entry = waiting({ id: ZURICH, title: 'Zurich fair', flagged: true })
  const krone = { ...above(null), id: TRAM, merchant: 'Hotel Krone', spentOn: '2026-03-04' }
  const { user, sent } = open(entry, [above(null), krone], {
    [key]: () => json({ id: ZURICH, state: 'draft', level: 1, version: 9 }),
  })
  const list = within(await screen.findByRole('list', { name: 'Expenses of this report' }))
  await user.click(list.getByRole('button', { name: 'Hotel Krone' }))
  const detail = within(await screen.findByRole('region', { name: 'Hotel Krone' }))
  await user.click(detail.getByRole('button', { name: 'Ask Luc why' }))
  await user.click(detail.getByRole('button', { name: 'Send question' }))
  const reason = 'Hotel Krone, 4 March. Why did this hotel cost more than the limit?'
  await waitFor(() => expect(sent(key)).toEqual([{ version: 3, reason }]))
})

test.each([
  ['warns, its day of booking is shown', { level: 'warn', days: 30, travelClass: null }, true],
  ['only informs, its day of booking is told to nobody', null, false],
] as const)('where the rule for a flight %s', async (_name, longFlight, isShown) => {
  const facts = { travelsBy: 'flight', fromCity: 'Geneva', toCity: 'New York' } as const
  const flight = sentOf(
    'flight',
    { ...facts, bookedOn: '2026-01-02', departsOn: '2026-03-13' },
    policyWith(longFlight ? { longFlight } : {}),
  )
  open({ ...hotel, findings: [], flagged: false }, [flight])
  await screen.findByRole('button', { name: 'Approve expense' })
  expect(screen.getByRole('main')).toHaveTextContent(/Journey\s*Geneva – New York/)
  expect(screen.queryAllByText('Booked on')).toHaveLength(isShown ? 1 : 0)
})

test('people who were not counted are not put at a table, whatever was bought', async () => {
  const limit = { categoryId: 'office', unit: 'person', amount: 5_000, level: 'warn' } as const
  const supplies = sentOf('office', { categoryId: 'office', people: null }, policyWith({ limits: [limit] }))
  open({ ...hotel, findings: [], notChecked: true }, [supplies])
  expect(await screen.findByText('Not checked: the number of people is missing')).toBeInTheDocument()
})

test.each([
  [true, 'Something was found here, or a limit could not be checked. Open each one to decide.'],
  [false, 'Something was found here. Open each one to decide.'],
])('that a limit could not be checked is said only where it is so (%s)', async (notChecked, words) => {
  mockApi(answersFor(() => [bern, { ...diner, flagged: true, notChecked }]))
  renderApp('/approvals')
  expect(await screen.findByText(words)).toBeInTheDocument()
})

test('without a policy, and of what only informs, nothing is said', async () => {
  // The server keeps nothing of a rule that only informs.
  open({ ...hotel, findings: [], flagged: false }, [expenseOf()])
  await screen.findByRole('button', { name: 'Approve expense' })
  expect(screen.getByRole('main')).not.toHaveTextContent(/policy|checked|limit/i)
})

test('a flight that was booked late where the rule warns says so, with the reason', async () => {
  const sheet = policyWith({ longFlight: { level: 'warn', days: 30, travelClass: null } })
  const facts = { travelsBy: 'flight', fromCity: 'Geneva', toCity: 'New York' } as const
  const days = { bookedOn: '2026-03-01', departsOn: '2026-03-13' }
  const found = { ...ABOVE_IN_ZURICH, kind: 'policy-booking', explanation: 'It was urgent.' } as const
  open(hotel, [sentOf('flight', { ...facts, ...days, findings: [found] }, sheet)])
  const paper = await screen.findByRole('region', { name: 'The booking and the policy' })
  expect(within(paper).getByRole('heading', { level: 3 })).toHaveTextContent('Booked 12 days before departure')
  expect(paper).toHaveTextContent('It was urgent.')
  expect(screen.getByRole('main')).toHaveTextContent(/Journey\s*Geneva – New York/)
})

test('a limit that was not checked says what is missing, without a mark', async () => {
  const entry = { ...hotel, findings: [], flagged: false, notChecked: true }
  open(entry, [sentOf('hotel', { ...NIGHT, nights: null })])
  expect(await screen.findByText('Not checked: the number of nights is missing')).toBeInTheDocument()
  expect(screen.queryByText('Within the policy')).not.toBeInTheDocument()
  expect(screen.queryByText('To check')).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test.each([
  ['en', 'Not checked: the city and the number of nights are missing'],
  ['fr', 'Non vérifié : il manque la ville et le nombre de nuits'],
  ['de', 'Nicht geprüft: Es fehlen die Stadt und die Anzahl der Nächte'],
  ['it', 'Non verificato: mancano la città e il numero di notti'],
] as const)('two facts that are missing stand in one sentence (%s)', async (language, words) => {
  open({ ...hotel, findings: [], notChecked: true }, [sentOf('hotel', { ...NIGHT, city: null, nights: null })])
  await screen.findByRole('heading', { level: 1, name: 'Hotel Seeblick' })
  await act(() => applyLanguage(language))
  await waitFor(() => expect(document.body.textContent?.replaceAll('\u00a0', ' ')).toContain(words))
})

test('what was not checked is never approved with others, by a tick or by a key', async () => {
  const unchecked = { ...diner, notChecked: true }
  const approve = 'POST /api/approvals/approve'
  const queue = [bern, unchecked]
  const { calls } = mockApi({
    ...answersFor(() => queue),
    [`GET /api/reports/${DINER}`]: () =>
      json(whole(unchecked, { expenses: [sentOf('hotel', { ...NIGHT, nights: null })] })),
  })
  renderApp('/approvals')
  const user = userEvent.setup()
  const look = within(await screen.findByRole('list', { name: 'Look before you approve' }))
  expect(look.getByRole('listitem')).toHaveTextContent('Limit not checked')
  expect(look.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(within(screen.getByRole('list', { name: 'Nothing flagged' })).getAllByRole('checkbox')).toHaveLength(1)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  look.getByRole('link').focus()
  await user.keyboard('a')
  expect(await screen.findByRole('heading', { level: 1, name: 'Lantern Street Diner' })).toBeInTheDocument()
  expect(calls.filter(({ key }) => key === approve)).toEqual([])
})

test('in a report, what was not checked is opened before the whole is approved', async () => {
  const approve = `POST /api/approvals/${ZURICH}/approve`
  const entry = waiting({ id: ZURICH, title: 'Zurich fair', notChecked: true })
  const expenses = [
    above('Trade fair week.'),
    expenseOf({ id: TRAM, merchant: 'Trambahn Nord' }),
    sentOf('hotel', { ...NIGHT, id: BERN, merchant: 'Hotel Krone', nights: null }),
  ]
  const { user, sent } = open(entry, expenses, {
    [approve]: () => json({ id: ZURICH, state: 'approved', level: 1, version: 9 }),
  })
  const list = within(await screen.findByRole('list', { name: 'Expenses of this report' }))
  expect(list.getAllByRole('listitem').map((item) => /Limit not checked/.test(item.textContent ?? ''))).toEqual([
    ...[false, false, true],
  ])
  // What was found comes first. In this window the first slip is on the screen at once.
  expect(await screen.findByRole('region', { name: 'Hotel Seeblick' })).toBeInTheDocument()
  expect(screen.getByText('1 expense was not checked against the policy. Look at it first.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Show what was not checked' }))
  expect(await screen.findByRole('region', { name: 'Hotel Krone' })).toHaveTextContent(/Not checked/)
  expect(sent(approve)).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Approve report' }))
  await waitFor(() => expect(sent(approve)).toHaveLength(1))
})

test('a fact that was changed stands beside what was read, and one that was taken out is said too', async () => {
  const fields = [
    { field: 'nights' as const, read: '2', sent: '' },
    { field: 'travelsBy' as const, read: 'flight', sent: 'train' },
    { field: 'toCity' as const, read: 'Vienna', sent: 'Linz' },
    { field: 'bookedOn' as const, read: '2026-02-20', sent: '' },
  ]
  const changed = { kind: 'differs-from-reading', level: 'warn', rule: null, otherExpenseId: null, explanation: null }
  const findings = [{ ...changed, detail: { fields } }] as SentExpense['findings']
  const facts = { travelsBy: 'train', fromCity: 'Zurich', toCity: 'Linz', nights: null, bookedOn: null } as const
  open(hotel, [sentOf('hotel', { ...facts, findings })])
  const main = within(await screen.findByRole('main'))
  const line = async (name: string) => (await main.findByText(name, { selector: 'dt' })).nextElementSibling
  expect(await line('Nights')).toHaveTextContent(/^left empty.*Read on the receipt: 2$/)
  expect(await line('Journey')).toHaveTextContent(
    /^Train: Zurich – Linz.*Read on the receipt: Flight.*Read on the receipt: Vienna$/,
  )
  expect(await line('Booked on')).toHaveTextContent(/^left empty.*Read on the receipt: 20 February$/)
})
