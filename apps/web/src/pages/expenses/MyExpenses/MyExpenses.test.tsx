import type { Role } from '@reimbear/core'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { ABOVE_IN_ZURICH, ACME_POLICY, judgedBy, policyWith, ZURICH } from '../../../../test/acme-policy.ts'
import { held, json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { homeAnswers } from '../../../../test/home-answers.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { i18n } from '../../../i18n/index.ts'
import { backBy, expenseOf, LUC, newId, PARKING, receiptOf, reportOf, untouchedOf } from './sample.ts'

vi.mock('../../../app/slots/useApprovalsWaiting.ts', () => ({ useApprovalsWaiting: () => null }))
vi.mock('../../../app/slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => null }))
vi.mock('../../../app/slots/Bell.tsx', () => ({ Bell: () => null }))

type Home = NonNullable<Parameters<typeof homeAnswers>[0]>
type Expense = NonNullable<Home['loose']>[number]
type Answers = Parameters<typeof mockApi>[0]

const ACME = newId()
const NEW_REPORT = '0b7c9a52-5f0e-4b1d-8c55-2f1a4b520c1e'
const ACCOUNT = {
  id: newId(),
  name: LUC.name,
  ibanEnd: '2957',
  national: null,
  address: { postCode: '8000', town: 'Zurich', country: 'CH' },
}

function open(home: Home, { roles = ['employee'], more = {} }: { roles?: Role[]; more?: Answers } = {}) {
  const user = { id: LUC.userId, name: LUC.name, email: 'luc@acme.test', locale: i18n.language }
  const mocked = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () => json({ companies: [{ id: ACME, name: 'Acme', roles, ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    ...homeAnswers(home),
    ...more,
  })
  return { ...mocked, ...renderApp('/') }
}

const list = (name: string) => screen.findByRole('list', { name })
const lines = async (name: string) => within(await list(name)).getAllByRole('listitem')
const line = async (listName: string, name: string) => {
  const item = (await within(await list(listName)).findByRole('link', { name })).closest('li')
  if (item === null) throw new Error(`${name} is not on a line`)
  return item
}
const WAITING = 'What waits for you'
const UNSENT = 'Expenses and reports that are not sent'
const SENT = 'Expenses and reports on their way'

test('a first visit says how to begin, and shows no empty list', async () => {
  const { location } = open({})
  expect(await screen.findByRole('heading', { level: 2, name: 'No expenses yet' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'My expenses' })).toBeInTheDocument()
  expect(within(screen.getByRole('main')).queryByRole('list')).not.toBeInTheDocument()
  expect(screen.queryByText('You get back')).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Add an expense' }))
  expect(location()).toBe('/expenses/new')
})

test('however much a person has, the page asks for lists alone, each of them once', async () => {
  const receipts = Array.from({ length: 9 }, () => receiptOf({}, ['date']))
  const read = receipts.map(({ id }) => expenseOf({ receiptId: id }))
  const drafts = [read.slice(0, 3), read.slice(3, 6)].map((expenses) => reportOf({ expenses }))
  const sent = Array.from({ length: 4 }, (_, index) =>
    reportOf({ title: `Trip ${index}`, state: 'submitted', expenses: [expenseOf()], waitingFor: ['Mia Keller'] }),
  )
  const { calls } = open({ loose: read.slice(6), reports: [...drafts, ...sent], receipts })
  expect(await line(SENT, 'Trip 3')).toHaveTextContent('Mia Keller has it')
  expect(await lines(WAITING)).toHaveLength(3)
  const asked = calls.map(({ key }) => key).filter((key) => /expenses|reports|receipts/.test(key))
  // All that is with the person and their last expenses, then the reports of each state.
  expect(asked.sort()).toEqual([
    ...Array.from({ length: 2 }, () => 'GET /api/expenses'),
    ...Array.from({ length: 6 }, () => 'GET /api/reports'),
  ])
})

test('a returned report comes first, with the question of whoever returned it', async () => {
  const unfinished = expenseOf({ merchant: 'Kaffeehaus Goldregen', missing: ['categoryId'] })
  const lyon = reportOf({
    title: 'Lyon supplier visit',
    expenses: [expenseOf(), expenseOf()],
    steps: [backBy('ask-correction', 'Which customer was this for?')],
  })
  open({ loose: [unfinished], reports: [lyon] })
  const [first, second] = await lines(WAITING)
  expect(first).toHaveTextContent('Lyon supplier visit')
  expect(first).toHaveTextContent('Sent back “Which customer was this for?”')
  expect(within(first as HTMLElement).getByRole('link', { name: 'Correct: Lyon supplier visit' })).toHaveAttribute(
    'href',
    `/reports/${lyon.id}`,
  )
  expect(second).toHaveTextContent('Kaffeehaus Goldregen')
  expect(second).toHaveTextContent('Category missing')
  expect(screen.queryByRole('heading', { name: 'Not sent yet' })).not.toBeInTheDocument()
  expect(screen.queryByText(/was read\.$/)).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a purchase opens in its form, and a trip in that of the trips', async () => {
  const lunch = expenseOf({ merchant: 'Gasthaus Krone' })
  const trip = expenseOf({
    kind: 'mileage',
    merchant: null,
    trip: { vehicleId: ACCOUNT.id, from: 'Zurich', to: 'Winterthur', metres: 48_000, measured: null },
  })
  open({ loose: [lunch, trip] })
  const linkOf = async (name: string) => within(await line(UNSENT, name)).getByRole('link', { name })
  expect(await linkOf('Gasthaus Krone')).toHaveAttribute('href', `/expenses/${lunch.id}`)
  expect(await linkOf('Zurich – Winterthur')).toHaveAttribute('href', `/mileage/${trip.id}`)
})

test('what waits comes before what is owed, and that before what is on its way', async () => {
  open({
    loose: [expenseOf({ missing: ['amount', 'categoryId'], amount: null, companyAmount: null })],
    reports: [reportOf({ title: 'Osaka trade fair', state: 'approved', expenses: [expenseOf()] })],
    owed: 64_174,
    account: { confirmed: ACCOUNT, pending: null, refused: null, held: null },
  })
  await list(WAITING)
  const headings = within(screen.getByRole('main')).getAllByRole('heading', { level: 2 })
  expect(headings.map((heading) => heading.textContent)).toEqual(['Waiting for you', 'You get back', 'On their way'])
  expect(await lines(WAITING)).toHaveLength(1)
  expect((await lines(WAITING))[0]).toHaveTextContent('2 fields to fill in')
})

test('an expense that was withdrawn is nowhere, nor the report that was made for it', async () => {
  const left = reportOf({ title: 'Taxi Morgenrot', single: true, expenses: [], steps: [backBy('withdraw', null)] })
  open({ loose: [expenseOf()], reports: [left] })
  expect(await lines(UNSENT)).toHaveLength(1)
  expect(screen.queryByText(/Taxi Morgenrot/)).not.toBeInTheDocument()
})

test('what a person took back themself is not sent yet, and nobody sent it back', async () => {
  const taxi = expenseOf({ merchant: 'Taxi Morgenrot' })
  const alone = reportOf({ single: true, expenses: [taxi], steps: [backBy('withdraw', null)] })
  const lyon = reportOf({ title: 'Lyon', expenses: [expenseOf()], steps: [backBy('withdraw', null)] })
  open({ reports: [alone, lyon] })
  expect(await line(UNSENT, 'Taxi Morgenrot')).not.toHaveTextContent(/report/i)
  expect(await line(UNSENT, 'Lyon')).toHaveTextContent('Report, ready to send')
  expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument()
  expect(screen.queryByText('Sent back')).not.toBeInTheDocument()
})

test('an expense is sent on its own, once, and then stands on its way with whoever has it', async () => {
  const taxi = expenseOf({ merchant: 'Taxi Morgenrot', version: 3 })
  const home: Home = { loose: [taxi] }
  const sent = reportOf({ single: true, state: 'submitted', expenses: [taxi], waitingFor: ['Mia Keller'] })
  const { calls } = open(home, {
    more: {
      'POST /api/expenses/submit': () => {
        Object.assign(home, { loose: [], reports: [sent] })
        return json({ results: [{ id: taxi.id, reportId: sent.id, code: null }] })
      },
      [`GET /api/reports/${sent.id}`]: () => json(sent),
    },
  })
  const user = userEvent.setup()
  await user.dblClick(within(await line(UNSENT, 'Taxi Morgenrot')).getByRole('button', { name: /^Send/ }))
  const item = await line(SENT, 'Taxi Morgenrot')
  await waitFor(() => expect(item).toHaveTextContent('Sent Mia Keller has it'))
  expect(item).not.toHaveTextContent(/report/i)
  expect(within(item).getByRole('link', { name: 'Taxi Morgenrot' })).toHaveAttribute('href', `/reports/${sent.id}`)
  expect(screen.queryByRole('button', { name: /^Send/ })).not.toBeInTheDocument()
  expect(screen.getAllByText('Expense sent')).not.toHaveLength(0)
  expect(screen.getAllByText('Mia Keller will look at it.')).not.toHaveLength(0)
  expect(calls.filter(({ key }) => key === 'POST /api/expenses/submit').map(({ body }) => body)).toEqual([
    { expenses: [{ id: taxi.id, version: 3 }], explanations: [] },
  ])
})

test('an expense that was sent is not offered again when the page cannot be loaded anew', async () => {
  const taxi = expenseOf({ merchant: 'Taxi Morgenrot' })
  const reportId = newId()
  let isAway = false
  const answers = homeAnswers({ loose: [taxi] })
  open(
    {},
    {
      more: {
        ...answers,
        'GET /api/expenses': (body, request) =>
          isAway ? json({ code: 'UNKNOWN' }, 502) : answers['GET /api/expenses'](body, request),
        'POST /api/expenses/submit': () => {
          isAway = true
          return json({ results: [{ id: taxi.id, reportId, code: null }] })
        },
        [`GET /api/reports/${reportId}`]: () => json({ code: 'UNKNOWN' }, 502),
      },
    },
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Send: Taxi Morgenrot' }))
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(screen.getAllByText('Expense sent')).not.toHaveLength(0)
  expect(screen.queryByRole('button', { name: 'Send: Taxi Morgenrot' })).not.toBeInTheDocument()
})

test('of several ticked expenses, those that cannot be sent stay, each with its reason', async () => {
  const lunch = expenseOf({ merchant: 'Riad des Trois Citronniers' })
  const taxi = expenseOf({ merchant: 'Taxi Morgenrot', amount: 3800 })
  const tram = expenseOf({ merchant: 'Wiener Stadttram' })
  const home: Home = { loose: [lunch, taxi, tram] }
  const sent = reportOf({ single: true, state: 'submitted', expenses: [lunch], waitingFor: ['Mia Keller'] })
  const finding = { kind: 'receipt-required', level: 'block', rule: null, otherExpenseId: null, explanation: null }
  open(home, {
    more: {
      'POST /api/expenses/submit': () => {
        Object.assign(home, { loose: [taxi, tram], reports: [sent] })
        return json({
          results: [
            { id: lunch.id, reportId: sent.id, code: null },
            { id: taxi.id, reportId: null, code: 'RULE_BLOCKS', findings: [{ expenseId: taxi.id, ...finding }] },
            { id: tram.id, reportId: null, code: 'CHANGED_MEANWHILE' },
          ],
        })
      },
      [`GET /api/reports/${sent.id}`]: () => json(sent),
    },
  })
  for (const { merchant } of [lunch, taxi, tram]) {
    fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${merchant}` }))
  }
  expect(screen.getByText('CHF 85.00').closest('p')).toHaveTextContent('3 expenses, CHF 85.00')
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await line(SENT, 'Riad des Trois Citronniers')).toBeInTheDocument()
  const [first, second] = screen.getAllByRole('alert').filter((alert) => /stays here/.test(alert.textContent ?? ''))
  expect(first).toHaveTextContent('Taxi Morgenrot stays here')
  expect(first).toHaveTextContent('The receipt is missing, and the company asks for one')
  expect(second).toHaveTextContent('Wiener Stadttram stays here')
  expect(second).toHaveTextContent('This was changed since you opened it.')
  expect(await lines(UNSENT)).toHaveLength(2)
})

test('an expense that a rule stops says so on its line, and is opened instead of sent', async () => {
  const finding = { kind: 'receipt-required', level: 'block', otherExpenseId: null, explanation: null } as const
  const taxi = expenseOf({ merchant: 'Taxi Morgenrot', findings: [finding] })
  open({ loose: [taxi] })
  const item = await line(UNSENT, 'Taxi Morgenrot')
  expect(item).toHaveTextContent('Receipt missing')
  expect(within(item).queryByRole('button')).not.toBeInTheDocument()
  expect(within(item).getByRole('link', { name: 'Open: Taxi Morgenrot' })).toHaveAttribute(
    'href',
    `/expenses/${taxi.id}`,
  )
})

test('ticked expenses go into a new report; a lost answer does not make a second one', async () => {
  const [one, two] = [expenseOf({ merchant: 'Alpenbahn' }), expenseOf({ merchant: 'Druckerei Falter' })]
  const home: Home = { loose: [one, two] }
  const made = reportOf({ title: 'Vienna customer visit', expenses: [one, two] })
  let attempts = 0
  const { calls } = open(home, {
    more: {
      'POST /api/reports': () => {
        attempts += 1
        if (attempts === 1) return json({ code: 'UNKNOWN' }, 502)
        Object.assign(home, { loose: [], reports: [made] })
        return json({ id: made.id, number: 7, version: 1 }, 201)
      },
      [`GET /api/reports/${made.id}`]: () => json(made),
    },
  })
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Alpenbahn' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Druckerei Falter' }))
  fireEvent.click(screen.getByRole('button', { name: 'Put in a report' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Put in a report' }))
  expect(await axeViolations(document.body)).toEqual([])
  expect(dialog.getByRole('button', { name: 'Create report' })).toBeDisabled()
  fireEvent.change(dialog.getByLabelText('Name of the new report'), { target: { value: ' Vienna customer visit ' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Create report' }))
  expect(await dialog.findByText(/^Something went wrong/)).toBeInTheDocument()
  fireEvent.click(dialog.getByRole('button', { name: 'Create report' }))
  expect(await line(UNSENT, 'Vienna customer visit')).toHaveTextContent('2 expenses')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  const bodies = calls.filter(({ key }) => key === 'POST /api/reports').map(({ body }) => body)
  expect(bodies[0]).toMatchObject({ title: 'Vienna customer visit', expenseIds: [one.id, two.id] })
  expect(bodies[1]).toEqual(bodies[0])
})

test('ticked expenses join a draft, with the version that the person saw', async () => {
  const one = expenseOf({ merchant: 'Alpenbahn' })
  const lyon = reportOf({ title: 'Lyon', version: 4, expenses: [expenseOf()] })
  const alone = reportOf({ title: 'Alone', single: true, expenses: [expenseOf({ merchant: 'Alone' })] })
  const home: Home = { loose: [one], reports: [lyon, alone] }
  const { calls } = open(home, {
    more: {
      [`PATCH /api/reports/${lyon.id}`]: () => {
        Object.assign(home, { loose: [] })
        return json({ version: 5 })
      },
    },
  })
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Alpenbahn' }))
  fireEvent.click(screen.getByRole('button', { name: 'Put in a report' }))
  const select = screen.getByRole('combobox', { name: 'Report' })
  expect(
    within(select)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['New report', 'Lyon'])
  fireEvent.change(select, { target: { value: lyon.id } })
  fireEvent.click(screen.getByRole('button', { name: 'Add to report' }))
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select Alpenbahn' })).not.toBeInTheDocument())
  expect(calls.find(({ key }) => key.startsWith('PATCH'))?.body).toEqual({ version: 4, add: [one.id] })
})

describe('deleting', () => {
  const remove = (home: Home, refusals: Record<string, () => Response> = {}) => {
    const answers = (home.loose ?? []).map(({ id }) => [
      `DELETE /api/expenses/${id}`,
      () => {
        const refusal = refusals[id]?.()
        if (refusal) return refusal
        home.loose = (home.loose ?? []).filter((each) => each.id !== id)
        return new Response(null, { status: 204 })
      },
    ])
    return Object.fromEntries(answers) as Answers
  }
  const ask = async (user: ReturnType<typeof userEvent.setup>, ...merchants: string[]) => {
    for (const merchant of merchants) {
      await user.click(await screen.findByRole('checkbox', { name: `Select ${merchant}` }))
    }
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    return within(await screen.findByRole('dialog'))
  }

  test('several ticked expenses go together, after a question that says what goes and what stays', async () => {
    const [taxi, train, lunch] = [
      expenseOf({ merchant: 'Taxi Morgenrot', receiptId: newId() }),
      expenseOf({ merchant: 'Alpenbahn', wasSent: true }),
      expenseOf({ merchant: 'Gasthaus Krone' }),
    ]
    const home: Home = { loose: [taxi, train, lunch] }
    const { calls } = open(home, {
      more: { ...remove(home), [`GET /api/receipts/${taxi.receiptId}`]: () => json(receiptOf()) },
    })
    const user = userEvent.setup()
    const dialog = await ask(user, 'Taxi Morgenrot', 'Alpenbahn')
    expect(dialog.getByRole('heading', { name: 'Delete 2 expenses?' })).toBeInTheDocument()
    expect(dialog.getByText('This cannot be undone.')).toBeInTheDocument()
    expect(dialog.getByText('Taxi Morgenrot')).toBeInTheDocument()
    expect(dialog.getByText('Alpenbahn')).toBeInTheDocument()
    expect(dialog.getByText('Receipts that were never sent go too.')).toBeInTheDocument()
    expect(dialog.getByText('One of them was sent before. What was sent then stays on record.')).toBeInTheDocument()
    expect(await axeViolations(document.body)).toEqual([])
    expect(calls.filter(({ key }) => key.startsWith('DELETE'))).toEqual([])

    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await lines(UNSENT)).toHaveLength(1)
    expect(screen.getAllByText('2 expenses deleted')).not.toHaveLength(0)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Gasthaus Krone' })).toHaveFocus())
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  test('what waits for the person can be ticked and deleted too, but not a report', async () => {
    const [kiosk, hotel] = [
      expenseOf({ merchant: 'Kiosk', missing: ['categoryId'] }),
      expenseOf({ merchant: 'Hotel Post', missing: ['categoryId'] }),
    ]
    const back = expenseOf({ merchant: 'Taxi Morgenrot', wasSent: true })
    const alone = reportOf({ single: true, expenses: [back], steps: [backBy('refuse', 'Which client?')] })
    const lyon = reportOf({ title: 'Lyon', expenses: [expenseOf()], steps: [backBy('refuse', 'Which client?')] })
    const home: Home = { loose: [kiosk, hotel], reports: [lyon, alone] }
    const { calls } = open(home, {
      more: {
        ...remove(home),
        [`DELETE /api/expenses/${back.id}`]: () => {
          home.reports = [lyon]
          return new Response(null, { status: 204 })
        },
      },
    })
    const user = userEvent.setup()
    expect(await line(WAITING, 'Lyon')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Select Lyon' })).not.toBeInTheDocument()
    const dialog = await ask(user, 'Taxi Morgenrot', 'Kiosk')
    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await lines(WAITING)).toHaveLength(2))
    expect(calls.filter(({ key }) => key.startsWith('DELETE')).map(({ key }) => key)).toEqual([
      `DELETE /api/expenses/${back.id}`,
      `DELETE /api/expenses/${kiosk.id}`,
    ])
    await waitFor(() => expect(screen.getByRole('link', { name: 'Hotel Post' })).toHaveFocus())
  })

  test('one that is gone already is no error, and one that cannot go stays with its reason', async () => {
    const [taxi, train, lunch] = [
      expenseOf({ merchant: 'Taxi Morgenrot' }),
      expenseOf({ merchant: 'Alpenbahn' }),
      expenseOf({ merchant: 'Gasthaus Krone' }),
    ]
    const home: Home = { loose: [taxi, train, lunch] }
    const goneElsewhere = () => {
      home.loose = (home.loose ?? []).filter(({ id }) => id !== taxi.id)
      return json({ code: 'NOT_FOUND' }, 404)
    }
    open(home, {
      more: remove(home, { [taxi.id]: goneElsewhere, [train.id]: () => json({ code: 'REPORT_NOT_DRAFT' }, 409) }),
    })
    const user = userEvent.setup()
    const dialog = await ask(user, 'Taxi Morgenrot', 'Alpenbahn')
    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Alpenbahn stays here')).toBeInTheDocument()
    expect(screen.getByText(/^This was already sent/)).toBeInTheDocument()
    expect(await lines(UNSENT)).toHaveLength(2)
    expect(screen.getAllByText('Expense deleted')).not.toHaveLength(0)
  })

  test('nothing looks as if it stopped a deletion that is under way', async () => {
    const names = ['Taxi Morgenrot', 'Alpenbahn', 'Gasthaus Krone']
    const loose = names.map((merchant) => expenseOf({ merchant }))
    const home: Home = { loose }
    const answers = remove(home)
    const first = `DELETE /api/expenses/${loose[0]?.id}`
    const slow = held(() => answers[first]?.(undefined, new Request('http://localhost')) as Response)
    const { calls } = open(home, { more: { ...answers, [first]: slow.answer } })
    const user = userEvent.setup()
    const dialog = await ask(user, ...names)
    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    expect(dialog.getByRole('status')).toHaveTextContent('The expenses are being deleted.')
    expect(await axeViolations(document.body)).toEqual([])
    for (const name of ['Cancel', 'Close']) {
      expect(dialog.getByRole('button', { name })).toBeDisabled()
      await user.click(dialog.getByRole('button', { name }))
    }
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Delete 3 expenses?' })).toBeInTheDocument()
    expect(calls.filter(({ key }) => key.startsWith('DELETE'))).toHaveLength(1)

    slow.release()
    expect(await screen.findByRole('heading', { name: 'No expenses yet' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getAllByText('3 expenses deleted')).not.toHaveLength(0)
  })

  test('the ticks stay when the request failed', async () => {
    const [taxi, train] = [expenseOf({ merchant: 'Taxi Morgenrot' }), expenseOf({ merchant: 'Alpenbahn' })]
    const home: Home = { loose: [taxi, train] }
    let isDown = true
    const down = () => (isDown ? json({ code: 'SERVER_ERROR' }, 500) : (undefined as unknown as Response))
    open(home, { more: remove(home, { [train.id]: down }) })
    const user = userEvent.setup()
    const dialog = await ask(user, 'Taxi Morgenrot', 'Alpenbahn')
    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    expect((await screen.findAllByText(/^The server could not complete the request/)).length).toBeGreaterThan(0)
    await waitFor(async () => expect(await lines(UNSENT)).toHaveLength(1))
    expect(screen.getByRole('checkbox', { name: 'Select Alpenbahn' })).toBeChecked()
    isDown = false
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('heading', { name: 'No expenses yet' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'My expenses' })).toHaveFocus())
  })
})

test('the ticks stay when the request that sends them failed', async () => {
  const [taxi, train] = [expenseOf({ merchant: 'Taxi Morgenrot' }), expenseOf({ merchant: 'Alpenbahn' })]
  open({ loose: [taxi, train] }, { more: { 'POST /api/expenses/submit': () => json({ code: 'SERVER_ERROR' }, 500) } })
  const user = userEvent.setup()
  for (const name of ['Select Taxi Morgenrot', 'Select Alpenbahn']) {
    await user.click(await screen.findByRole('checkbox', { name }))
  }
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect((await screen.findAllByText(/^The server could not complete the request/)).length).toBeGreaterThan(0)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
  expect(screen.getByRole('checkbox', { name: 'Select Taxi Morgenrot' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Select Alpenbahn' })).toBeChecked()
})

test('a report is sent from its line when it is complete, and opened when it is not', async () => {
  const bern = reportOf({ title: 'Bern', version: 2, expenses: [expenseOf()], waitingFor: ['Mia Keller'] })
  const lyon = reportOf({ title: 'Lyon', expenses: [expenseOf({ missing: ['categoryId'] })] })
  const empty = reportOf({ title: 'Later', expenses: [] })
  const home: Home = { reports: [bern, lyon, empty] }
  const { calls } = open(home, {
    more: {
      [`POST /api/reports/${bern.id}/submit`]: () => {
        home.reports = [{ ...bern, state: 'submitted', submittedAt: '2026-03-12T09:00:00.000Z' }, lyon, empty]
        return json({ total: 2350, changedAmounts: [], version: 3 })
      },
    },
  })
  const unfinished = await line(UNSENT, 'Lyon')
  expect(unfinished).toHaveTextContent('Something is missing')
  expect(within(unfinished).getByRole('link', { name: 'Open: Lyon' })).toBeInTheDocument()
  expect(await line(UNSENT, 'Later')).toHaveTextContent('No expense yet')
  fireEvent.click(screen.getByRole('button', { name: 'Send: Bern' }))
  await waitFor(async () => expect(await line(SENT, 'Bern')).toHaveTextContent('Sent Mia Keller has it'))
  expect(screen.getAllByText('Report sent')).not.toHaveLength(0)
  expect(calls.find(({ key }) => key.endsWith('/submit'))?.body).toEqual({ version: 2, explanations: [] })
})

describe('a report whose sending got no answer', () => {
  const lost = () => json({ code: 'UNKNOWN' }, 502)
  const sendBern = async (submit: (home: Home) => Response, more: (home: Home) => Answers = () => ({})) => {
    const bern = reportOf({ title: 'Bern', expenses: [expenseOf()], waitingFor: ['Mia Keller'] })
    const home: Home = { reports: [bern] }
    const arrive = () => {
      home.reports = [{ ...bern, state: 'submitted', submittedAt: '2026-03-12T09:00:00.000Z' }]
    }
    open(home, {
      more: {
        [`POST /api/reports/${bern.id}/submit`]: () => {
          arrive()
          return submit(home)
        },
        ...more(home),
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Send: Bern' }))
    return home
  }

  test.each([
    ['whose answer was lost', lost],
    ['that was sent already', () => json({ code: 'REPORT_NOT_DRAFT' }, 409)],
  ])('counts as sent when it arrived: one %s', async (_name, answer) => {
    await sendBern(answer)
    await waitFor(async () => expect(await line(SENT, 'Bern')).toHaveTextContent('Sent Mia Keller has it'))
    expect(screen.getAllByText('Report sent')).not.toHaveLength(0)
    expect(screen.getAllByText('Mia Keller will look at it.')).not.toHaveLength(0)
    expect(screen.queryByText(/stays here/)).not.toBeInTheDocument()
  })

  test('says the total when it became another one meanwhile', async () => {
    await sendBern((home) => {
      home.reports = (home.reports ?? []).map((report) => ({ ...report, total: 2400 }))
      return lost()
    })
    expect((await screen.findAllByText(/CHF 24\.00/)).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Report sent')).not.toHaveLength(0)
  })

  test('stays with its reason when it did not arrive', async () => {
    await sendBern((home) => {
      home.reports = (home.reports ?? []).map((report) => ({ ...report, state: 'draft', submittedAt: null }))
      return lost()
    })
    expect(await screen.findByText('Bern stays here')).toBeInTheDocument()
    expect(await line(UNSENT, 'Bern')).toBeInTheDocument()
    expect(screen.queryByText('Report sent')).not.toBeInTheDocument()
  })

  test('is not said to stay once the page shows it on its way', async () => {
    let isAway = false
    await sendBern(
      () => {
        isAway = true
        return lost()
      },
      (home) => {
        const [bern] = home.reports ?? []
        const all = homeAnswers(home)['GET /api/reports']
        return {
          [`GET /api/reports/${bern?.id}`]: () => (isAway ? lost() : json(home.reports?.[0])),
          'GET /api/reports': (body, request) => (isAway ? lost() : all(body, request)),
        }
      },
    )
    expect(await screen.findByText('Bern stays here')).toBeInTheDocument()
    const again = await screen.findByRole('button', { name: 'Try again' })
    isAway = false
    fireEvent.click(again)
    expect(await line(SENT, 'Bern')).toBeInTheDocument()
    expect(screen.queryByText(/stays here/)).not.toBeInTheDocument()
  })
})

test('an expense above a limit of the policy says by how much, and its reason goes along again', async () => {
  const { rule: _, ...finding } = { ...ABOVE_IN_ZURICH, explanation: 'Trade fair week.' }
  const hotel = expenseOf({ merchant: 'Hotel Seeblick', findings: [finding] })
  const flight = expenseOf({ merchant: 'Nordair', findings: [{ ...finding, kind: 'policy-booking' }] })
  const { calls } = open(
    { loose: [hotel, flight] },
    { more: { 'POST /api/expenses/submit': () => json({ results: [] }) } },
  )
  expect(await line(UNSENT, 'Hotel Seeblick')).toHaveTextContent(/Above the limit: CHF.38(?!\.)/)
  expect(await line(UNSENT, 'Nordair')).toHaveTextContent('Booked late')
  fireEvent.click(screen.getByRole('button', { name: 'Send: Hotel Seeblick' }))
  const sent = () => calls.find(({ key }) => key === 'POST /api/expenses/submit')?.body
  await waitFor(() =>
    expect(sent()).toMatchObject({ explanations: [{ kind: 'policy-amount', text: 'Trade fair week.' }] }),
  )
})

describe('above the policy, and nobody asked why yet', () => {
  const { rule: _, ...found } = ABOVE_IN_ZURICH
  const night = { spentOn: '2026-03-04', country: 'CH', city: 'Zurich', cityId: ZURICH, nights: 1, categoryId: newId() }
  const facts = { ...night, companyAmount: 25_800, meal: null, people: null }
  const journey = { travelsBy: null, fromCity: null, toCity: null, bookedOn: null, departsOn: null }
  const policy = judgedBy(ACME_POLICY, { ...facts, ...journey, id: newId() }, 'hotel')
  const hotelOf = (merchant: string) => expenseOf({ merchant, findings: [found], policy })
  const dialog = () => screen.findByRole('dialog', { name: 'Explain before you send' })
  const SUBMIT = 'POST /api/expenses/submit'

  test('an expense asks before it leaves its line, and gets the reason', async () => {
    const hotel = hotelOf('Hotel Seeblick')
    const home: Home = { loose: [hotel, expenseOf({ merchant: 'Alpenbahn' })] }
    const { calls } = open(home, { more: sendingFrom(home) })
    const user = userEvent.setup()
    const press = await screen.findByRole('button', { name: 'Send: Hotel Seeblick' })
    await user.click(press)
    // The list names no rule, and what the policy says of the expense does.
    expect(await dialog()).toHaveTextContent(
      /CHF.38\.00 above the limit \(17%\)\. It comes to CHF.258\.00, and the limit is CHF.220\.00 for a night in Zurich\./,
    )
    expect(await axeViolations(await dialog())).toEqual([])
    await user.keyboard('{Escape}')
    expect(press).toHaveFocus()
    expect(calls.filter(({ key }) => key === SUBMIT)).toEqual([])

    await user.click(press)
    await user.type(within(await dialog()).getByLabelText(/^Hotel Seeblick: Above the limit/), ' Trade fair week. ')
    await user.click(within(await dialog()).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByRole('link', { name: 'Alpenbahn' })).toHaveFocus())
    expect(calls.filter(({ key }) => key === SUBMIT).map(({ body }) => body)).toEqual([
      {
        expenses: [{ id: hotel.id, version: hotel.version }],
        explanations: [{ expenseId: hotel.id, kind: 'policy-amount', text: 'Trade fair week.' }],
      },
    ])
  })

  test('two limits that are exceeded by the same amount are each named by their own', async () => {
    const twoNights = {
      ...facts,
      ...journey,
      id: newId(),
      city: 'Bern',
      cityId: null,
      nights: 2,
      companyAmount: 43_800,
    }
    const limit = { categoryId: night.categoryId, unit: 'expense', amount: 36_000, level: 'warn' } as const
    const both = policyWith({ hotels: { level: 'warn' }, limits: [limit] }, { nights: ACME_POLICY.nights })
    // A finding has the city of the expense, also where the amount is the one for everywhere.
    const same = { city: 'Bern', limit: 36_000, counted: 43_800, excess: 7_800, percent: 22, others: 0 }
    const findings = [1, 2].map((times) => ({ ...found, detail: { fields: [], policy: { ...same, times } } }))
    open({ loose: [expenseOf({ merchant: 'Hotel Krone', findings, policy: judgedBy(both, twoNights, 'hotel') })] })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Send: Hotel Krone' }))
    expect(await dialog()).toHaveTextContent(/CHF.360\.00 for an expense\..*CHF.360\.00 for 2 nights in Bern\./)
  })

  test('ticked expenses ask for each of them at once, and leave without an answer too', async () => {
    const [one, two] = [hotelOf('Hotel Seeblick'), hotelOf('Hotel Krone')]
    const late = { ...found, kind: 'policy-booking' as const, explanation: 'The customer moved the day.' }
    const flight = expenseOf({ merchant: 'Nordair', findings: [late] })
    const home: Home = { loose: [one, two, flight] }
    const { calls } = open(home, { more: sendingFrom(home) })
    const user = userEvent.setup()
    for (const name of ['Hotel Seeblick', 'Hotel Krone', 'Nordair']) {
      await user.click(await screen.findByRole('checkbox', { name: `Select ${name}` }))
    }
    await user.click(screen.getByRole('button', { name: 'Send' }))
    const fields = within(await dialog()).getAllByRole('textbox')
    // What was said of the flight the last time is not asked again.
    expect(fields).toHaveLength(2)
    await user.type(fields[1] as HTMLElement, 'The others were full.')
    await user.click(within(await dialog()).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.filter(({ key }) => key === SUBMIT)).toHaveLength(1))
    expect(calls.find(({ key }) => key === SUBMIT)?.body).toMatchObject({
      expenses: [{ id: one.id }, { id: two.id }, { id: flight.id }],
      explanations: [
        { expenseId: flight.id, kind: 'policy-booking', text: 'The customer moved the day.' },
        { expenseId: two.id, kind: 'policy-amount', text: 'The others were full.' },
      ],
    })
  })

  test('a report asks for what is in it, and keeps what was written when it could not be sent', async () => {
    const hotel = hotelOf('Hotel Seeblick')
    const bern = reportOf({ title: 'Bern', version: 2, expenses: [expenseOf(), hotel] })
    const key = `POST /api/reports/${bern.id}/submit`
    const { calls } = open({ reports: [bern] }, { more: { [key]: () => json({ code: 'CHANGED_MEANWHILE' }, 409) } })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Send: Bern' }))
    await user.type(within(await dialog()).getByRole('textbox'), 'Trade fair week.')
    await user.click(within(await dialog()).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Bern stays here'))
    expect(calls.find((call) => call.key === key)?.body).toEqual({
      version: 2,
      explanations: [{ expenseId: hotel.id, kind: 'policy-amount', text: 'Trade fair week.' }],
    })
    await user.click(screen.getByRole('button', { name: 'Send: Bern' }))
    expect(within(await dialog()).getByRole('textbox')).toHaveValue('Trade fair week.')
  })
})

test.each([
  ['nights', 'How many nights?'],
  ['city', 'Which city?'],
  ['meal', 'Which meal?'],
  ['people', 'Who was there?'],
])('a fact that a rule of the policy needs is asked for (%s)', async (missing, question) => {
  open({ loose: [expenseOf({ merchant: 'Hotel Seeblick', missing: [missing] })] })
  expect(await line('What waits for you', 'Hotel Seeblick')).toHaveTextContent(question)
})

test('what was said the last time goes along when something is sent again from its line', async () => {
  const said = (explanation: string | null, otherExpenseId: string | null = null) => ({
    ...{ kind: otherExpenseId ? ('duplicate' as const) : ('receipt-required' as const), level: 'warn' as const },
    ...{ otherExpenseId, explanation },
  })
  const lunch = expenseOf({ merchant: 'Gasthaus Krone', findings: [said('Lost it in the train')] })
  const alone = reportOf({ single: true, expenses: [lunch], steps: [backBy('withdraw', null)] })
  // Two others look like it, and it was explained once.
  const twice = expenseOf({ findings: [said('We were two', newId()), said('We were two', newId())] })
  const quiet = expenseOf({ findings: [said(null)] })
  const bern = reportOf({ title: 'Bern', expenses: [twice, quiet], steps: [backBy('withdraw', null)] })
  const sentAlone = newId()
  const { calls } = open(
    { reports: [alone, bern] },
    {
      more: {
        'POST /api/expenses/submit': () => json({ results: [{ id: lunch.id, reportId: sentAlone, code: null }] }),
        [`GET /api/reports/${sentAlone}`]: () => json({ ...alone, id: sentAlone, state: 'submitted' }),
        [`POST /api/reports/${bern.id}/submit`]: () => json({ total: 4700, changedAmounts: [], version: 3 }),
      },
    },
  )
  const bodies = () => calls.filter(({ key }) => key.endsWith('/submit')).map(({ body }) => body)
  fireEvent.click(await screen.findByRole('button', { name: 'Send: Gasthaus Krone' }))
  await waitFor(() => expect(screen.getAllByText('Expense sent')).not.toHaveLength(0))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send: Bern' })).not.toHaveAttribute('aria-disabled'))
  fireEvent.click(screen.getByRole('button', { name: 'Send: Bern' }))
  await waitFor(() => expect(screen.getAllByText('Report sent')).not.toHaveLength(0))
  expect(bodies()).toEqual([
    {
      expenses: [{ id: lunch.id, version: 1 }],
      explanations: [{ expenseId: lunch.id, kind: 'receipt-required', text: 'Lost it in the train' }],
    },
    { version: 1, explanations: [{ expenseId: twice.id, kind: 'duplicate', text: 'We were two' }] },
  ])
})

/** Answers the sending of expenses as the server does: those with a code stay, and the others leave. */
function sendingFrom(home: Home, codes: Record<string, string> = {}): Answers {
  const reports = new Map(
    (home.loose ?? []).map((expense) => [
      expense.id,
      reportOf({ single: true, state: 'submitted', expenses: [expense], waitingFor: ['Mia Keller'] }),
    ]),
  )
  return {
    'POST /api/expenses/submit': (body) => {
      const { expenses } = body as { expenses: { id: string }[] }
      const sent = expenses.filter(({ id }) => codes[id] === undefined).map(({ id }) => id)
      home.loose = home.loose?.filter(({ id }) => !sent.includes(id)) ?? []
      home.reports = [...(home.reports ?? []), ...sent.flatMap((id) => reports.get(id) ?? [])]
      const reportOfSent = (id: string) => (sent.includes(id) ? reports.get(id)?.id : null)
      return json({ results: expenses.map(({ id }) => ({ id, reportId: reportOfSent(id), code: codes[id] ?? null })) })
    },
    ...Object.fromEntries([...reports.values()].map((report) => [`GET /api/reports/${report.id}`, () => json(report)])),
  }
}

test('after an expense is sent, the focus is on the next line, and at the end on what follows the list', async () => {
  const names = ['Alpenbahn', 'Taxi Morgenrot', 'Wiener Stadttram']
  const home: Home = { loose: names.map((merchant) => expenseOf({ merchant })) }
  open(home, { more: sendingFrom(home) })
  const user = userEvent.setup()
  const send = async (name: string) => {
    ;(await screen.findByRole('button', { name: `Send: ${name}` })).focus()
    await user.keyboard('{Enter}')
  }
  await send('Taxi Morgenrot')
  await waitFor(() => expect(screen.getByRole('link', { name: 'Wiener Stadttram' })).toHaveFocus())
  // The last line of the list has none after it, so the one before is next.
  await send('Wiener Stadttram')
  await waitFor(() => expect(screen.getByRole('link', { name: 'Alpenbahn' })).toHaveFocus())
  await user.tab()
  expect(screen.getByRole('button', { name: 'Send: Alpenbahn' })).toHaveFocus()
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.getByRole('heading', { name: 'On their way' })).toHaveFocus())
})

test('after several are sent and some stay, the focus is on the first that says why', async () => {
  const [one, two, three] = ['Alpenbahn', 'Taxi Morgenrot', 'Wiener Stadttram'].map((merchant) =>
    expenseOf({ merchant }),
  ) as [Expense, Expense, Expense]
  const home: Home = { loose: [one, two, three] }
  open(home, { more: sendingFrom(home, { [two.id]: 'CHANGED_MEANWHILE', [three.id]: 'CHANGED_MEANWHILE' }) })
  const user = userEvent.setup()
  for (const { merchant } of [one, two, three]) {
    await user.click(await screen.findByRole('checkbox', { name: `Select ${merchant}` }))
  }
  await user.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(document.activeElement).toHaveTextContent('Taxi Morgenrot stays here'))
  await user.tab()
  expect(screen.getByRole('link', { name: 'Open Taxi Morgenrot' })).toHaveFocus()
})

test('a line whose expense could not be sent leaves the focus to the reason', async () => {
  const taxi = expenseOf({ merchant: 'Taxi Morgenrot' })
  const home: Home = { loose: [taxi] }
  open(home, { more: sendingFrom(home, { [taxi.id]: 'CHANGED_MEANWHILE' }) })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Send: Taxi Morgenrot' }))
  await waitFor(() => expect(document.activeElement).toHaveTextContent('Taxi Morgenrot stays here'))
})

test('whoever went on to something else while an expense is sent is not called back', async () => {
  const home: Home = { loose: [expenseOf({ merchant: 'Alpenbahn' }), expenseOf({ merchant: 'Taxi Morgenrot' })] }
  open(home, { more: sendingFrom(home) })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Send: Alpenbahn' }))
  const add = screen.getByRole('button', { name: 'Add an expense' })
  add.focus()
  await waitFor(() => expect(screen.getAllByText('Expense sent')).not.toHaveLength(0))
  await line(SENT, 'Alpenbahn')
  expect(add).toHaveFocus()
})

test('after expenses are put in a report, the focus is on the line of that report', async () => {
  const [one, two] = [expenseOf({ merchant: 'Alpenbahn' }), expenseOf({ merchant: 'Druckerei Falter' })]
  const made = reportOf({ title: 'Vienna', expenses: [one] })
  const home: Home = { loose: [one, two] }
  open(home, {
    more: {
      'POST /api/reports': (body) => {
        // The page names the report that it makes.
        made.id = (body as { id: string }).id
        Object.assign(home, { loose: [two], reports: [made] })
        return json({ id: made.id, number: 7, version: 1 }, 201)
      },
      [`GET /api/reports/${NEW_REPORT}`]: () => json(made),
    },
  })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('checkbox', { name: 'Select Alpenbahn' }))
  vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(NEW_REPORT)
  await user.click(screen.getByRole('button', { name: 'Put in a report' }))
  await user.type(screen.getByLabelText('Name of the new report'), 'Vienna{Enter}')
  await waitFor(() => expect(screen.getByRole('link', { name: 'Vienna' })).toHaveFocus())
})

const HOTELS = { ...PARKING, id: newId(), name: 'Hotels', kind: 'hotel' as const }
const OFF = { level: null, days: null, travelClass: null }
/** A policy with an amount for a night, and nothing else. */
const WITH_HOTELS = {
  ...{ isSet: true, changedOn: null, currency: 'CHF', categories: [], team: null },
  rules: {
    ...{ meals: { level: null, amounts: [] }, guests: { level: null, amount: null }, hotels: { level: 'warn' } },
    ...{ shortFlight: OFF, longFlight: OFF },
  },
  nights: { elsewhere: 18_000, places: 0 },
}

test('a report with a field to confirm is opened, and one with a receipt being read waits for it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    const doubtful = receiptOf({}, ['date', 'total'])
    const read = receiptOf()
    const unsure = (value: unknown) => ({ value, certain: false })
    const stay = receiptOf({}, [], { facts: { city: unsure({ name: 'Zug', id: null }), nights: unsure(3) } })
    // What the server says of an expense whose receipt is not read yet.
    const byHand = { kind: 'typed-by-hand', level: 'warn', otherExpenseId: null, explanation: null } as const
    const running = receiptOf({ reading: { state: 'running', reason: null, fields: null } })
    const home: Home = {
      reports: [
        reportOf({ title: 'Bern', expenses: [expenseOf(), expenseOf({ receiptId: doubtful.id })] }),
        reportOf({
          title: 'Lyon',
          expenses: [expenseOf({ receiptId: read.id }), expenseOf({ receiptId: running.id, findings: [byHand] })],
        }),
        reportOf({
          title: 'Osaka',
          expenses: [expenseOf({ receiptId: doubtful.id, confirmedFields: ['date', 'total'] })],
        }),
        // What was read for the policy is only asked about where the expense says it, and where the policy uses it.
        reportOf({
          title: 'Zug',
          expenses: [
            expenseOf({
              ...{ receiptId: stay.id, categoryId: HOTELS.id, city: 'Zug', nights: 3 },
              confirmedFields: ['city'],
            }),
            expenseOf({ receiptId: stay.id, categoryId: HOTELS.id }),
            expenseOf({ receiptId: stay.id, categoryId: PARKING.id, city: 'Zug', nights: 3 }),
          ],
        }),
      ],
      receipts: [doubtful, read, running, stay],
      categories: [PARKING, HOTELS],
    }
    open(home, { more: { 'GET /api/policy': () => json(WITH_HOTELS) } })
    const bern = await line(UNSENT, 'Bern')
    expect(bern).toHaveTextContent('2 fields to confirm')
    expect(bern).not.toHaveTextContent('ready to send')
    expect(within(bern).getByRole('link', { name: 'Open: Bern' })).toBeInTheDocument()
    expect(within(bern).queryByRole('button')).not.toBeInTheDocument()
    expect(await line(UNSENT, 'Zug')).toHaveTextContent('1 field to confirm')
    const lyon = await line(UNSENT, 'Lyon')
    expect(lyon).toHaveTextContent('Being read')
    expect(within(lyon).queryByRole('button')).not.toBeInTheDocument()
    expect(within(await line(UNSENT, 'Osaka')).getByRole('button', { name: 'Send: Osaka' })).toBeInTheDocument()
    home.receipts = [doubtful, read, { ...receiptOf(), id: running.id }]
    await vi.advanceTimersByTimeAsync(6000)
    expect(await screen.findByRole('button', { name: 'Send: Lyon' })).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

/** Answers a change of an expense as the server does: what was missing is there. */
const savingIn = (home: Home, { id }: Expense, refusal?: string): Answers => ({
  [`PATCH /api/expenses/${id}`]: (body) => {
    if (refusal) return json({ code: refusal }, 409)
    const { version, ...changes } = body as { version: number }
    const saved = (expense: Expense): Expense => ({
      ...expense,
      ...changes,
      version: version + 1,
      companyAmount: 1800,
      missing: [],
    })
    home.loose = home.loose?.map((expense) => (expense.id === id ? saved(expense) : expense)) ?? []
    return json({ ...home.loose.find((expense) => expense.id === id), dropped: null })
  },
})
const AT_HOME: Answers = { 'GET /api/companies/current': () => json({ country: 'CH', currency: 'CHF' }) }

test('a receipt that was read without a doubt is saved from its line, with what was read', async () => {
  const receipt = receiptOf({}, [], {
    country: 'AT',
    currency: 'EUR',
    taxes: [{ label: 'USt', rate: 2000, amount: 300 }],
  })
  const parking = untouchedOf(receipt.id, { version: 4 })
  const home: Home = { loose: [parking], receipts: [receipt], categories: [PARKING] }
  const { calls } = open(home, { more: { ...AT_HOME, ...savingIn(home, parking) } })
  const item = await line(WAITING, 'Parkhaus Steinbrücke')
  expect(item).toHaveTextContent('11 March, Parking and tolls')
  expect(item).toHaveTextContent('Read without a doubt')
  expect(item).toHaveTextContent('EUR 18.00')
  expect(screen.queryByText(/^Save all/)).not.toBeInTheDocument()
  const user = userEvent.setup()
  await user.dblClick(within(item).getByRole('button', { name: 'Save: Parkhaus Steinbrücke' }))
  expect(await line(UNSENT, 'Parkhaus Steinbrücke')).toBeInTheDocument()
  expect(screen.getAllByText('Expense saved')).not.toHaveLength(0)
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Not sent yet' })).toHaveFocus())
  expect(calls.filter(({ key }) => key.startsWith('PATCH')).map(({ body }) => body)).toEqual([
    {
      version: 4,
      merchant: 'Parkhaus Steinbrücke',
      merchantLatin: null,
      spentOn: `${new Date().getFullYear()}-03-11`,
      country: 'AT',
      currency: 'EUR',
      amount: 1800,
      tip: null,
      categoryId: PARKING.id,
      taxes: [{ label: 'USt', rate: 2000, amount: 300 }],
    },
  ])
})

test('what was read for the policy is saved too while the policy cannot be asked for', async () => {
  const facts = { city: { value: { name: 'Zug', id: null }, certain: true }, nights: { value: 3, certain: true } }
  const receipt = receiptOf({}, [], { categoryId: HOTELS.id, facts })
  const stay = untouchedOf(receipt.id)
  const home: Home = { loose: [stay], receipts: [receipt], categories: [HOTELS] }
  const isDown = { 'GET /api/policy': () => json({ code: 'INTERNAL' }, 500) }
  const { calls } = open(home, { more: { ...AT_HOME, ...isDown, ...savingIn(home, stay) } })
  const item = await line(WAITING, 'Parkhaus Steinbrücke')
  await userEvent.setup().click(within(item).getByRole('button', { name: 'Save: Parkhaus Steinbrücke' }))
  await waitFor(() =>
    expect(calls.find(({ key }) => key.startsWith('PATCH'))?.body).toMatchObject({ city: 'Zug', nights: 3 }),
  )
})

test('all that were read without a doubt are saved at once; one that is refused stays with its reason', async () => {
  const receipts = ['Alpenbahn', 'Harbor Diner', 'Petit Taxi'].map((merchant) => receiptOf({}, [], { merchant }))
  const doubtful = receiptOf({}, ['total'], { merchant: 'Suzuran' })
  const loose = [...receipts, doubtful].map(({ id }) => untouchedOf(id))
  const [one, two, three] = loose as [Expense, Expense, Expense]
  const home: Home = { loose, receipts: [...receipts, doubtful], categories: [PARKING] }
  open(home, {
    more: {
      ...AT_HOME,
      ...savingIn(home, one),
      ...savingIn(home, two, 'CHANGED_MEANWHILE'),
      ...savingIn(home, three),
    },
  })
  const doubted = await line(WAITING, 'Suzuran')
  expect(within(doubted).getByRole('link', { name: 'Finish: Suzuran' })).toBeInTheDocument()
  expect(doubted).toHaveTextContent('1 field to confirm')
  expect(screen.getByText(/of them were read without a doubt/)).toHaveTextContent(
    '3 of them were read without a doubt.',
  )
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await userEvent.setup().click(screen.getByRole('button', { name: 'Save all 3' }))
  expect(await lines(UNSENT)).toHaveLength(2)
  expect(screen.getAllByText('2 expenses saved')).not.toHaveLength(0)
  await waitFor(() => expect(document.activeElement).toHaveTextContent('Harbor Diner stays here'))
  expect(await lines(WAITING)).toHaveLength(2)
})

test('five of what waits are on show, then all', async () => {
  const loose = Array.from({ length: 12 }, () => expenseOf({ missing: ['categoryId'] }))
  open({ loose })
  expect(await lines(WAITING)).toHaveLength(5)
  const more = screen.getByRole('button', { name: 'Show all 12' })
  expect(more).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(more)
  expect(await lines(WAITING)).toHaveLength(12)
  fireEvent.click(screen.getByRole('button', { name: 'Show the first five' }))
  expect(await lines(WAITING)).toHaveLength(5)
})

test('a receipt that is being read has a line, which becomes what was read', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    const reading = { state: 'running', reason: null, fields: null } as const
    const receipt = receiptOf({ reading })
    const nothing = {
      merchant: null,
      spentOn: null,
      amount: null,
      companyAmount: null,
      missing: ['merchant', 'amount'],
    }
    const home: Home = { loose: [expenseOf({ ...nothing, receiptId: receipt.id })], receipts: [receipt] }
    open(home)
    expect((await lines(WAITING))[0]).toHaveTextContent(/Receipt of .*Being read/)
    home.receipts = [{ ...receiptOf(), id: receipt.id }]
    await vi.advanceTimersByTimeAsync(6000)
    const item = await line(WAITING, 'Parkhaus Steinbrücke')
    expect(item).toHaveTextContent('Read, to check')
    expect(screen.getByText('Parkhaus Steinbrücke was read.')).toHaveAttribute('role', 'status')
  } finally {
    vi.useRealTimers()
  }
})

test('receipts that were read in the same moment are all announced, wherever their expenses are now', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    const running = () => receiptOf({ reading: { state: 'running', reason: null, fields: null } })
    const [one, two, three] = [running(), running(), running()]
    const typed = expenseOf({ merchant: 'Alpenbahn', receiptId: two.id, missing: ['categoryId'] })
    const inReport = expenseOf({ merchant: 'Kaffeehaus Goldregen', receiptId: three.id })
    const home: Home = {
      loose: [untouchedOf(one.id), typed],
      reports: [reportOf({ title: 'Lyon', expenses: [inReport] })],
      receipts: [one, two, three],
    }
    const { calls } = open(home)
    await line(WAITING, 'Alpenbahn')
    home.receipts = [one, two, three].map(({ id }) => ({ ...receiptOf(), id }))
    // It was completed meanwhile, in another window.
    home.loose = [untouchedOf(one.id), { ...typed, missing: [] }]
    const before = calls.filter(({ key }) => key === 'GET /api/bank-account').length
    await vi.advanceTimersByTimeAsync(6000)
    const told = await screen.findByText('Parkhaus Steinbrücke, Alpenbahn and Kaffeehaus Goldregen were read.')
    expect(told).toHaveAttribute('role', 'status')
    // Once for all of them.
    expect(calls.filter(({ key }) => key === 'GET /api/bank-account')).toHaveLength(before + 1)
  } finally {
    vi.useRealTimers()
  }
})

test('an expense that is gone or in a report meanwhile is one, and the page does not ask to be loaded again', async () => {
  const [taxi, train] = [expenseOf({ merchant: 'Taxi Morgenrot' }), expenseOf({ merchant: 'Alpenbahn' })]
  const codes = { [taxi.id]: 'UNKNOWN_EXPENSE', [train.id]: 'EXPENSE_IN_REPORT' }
  open(
    { loose: [taxi, train] },
    {
      more: {
        'POST /api/expenses/submit': (body) => {
          const { expenses } = body as { expenses: { id: string }[] }
          return json({ results: expenses.map(({ id }) => ({ id, reportId: null, code: codes[id] })) })
        },
      },
    },
  )
  const user = userEvent.setup()
  for (const name of ['Select Taxi Morgenrot', 'Select Alpenbahn']) {
    await user.click(await screen.findByRole('checkbox', { name }))
  }
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByText(/^This expense no longer exists/)).toBeInTheDocument()
  expect(screen.getByText(/^This expense is already in a report/)).toBeInTheDocument()
  expect(screen.queryByText(/load the page again/i)).not.toBeInTheDocument()
})

test('a receipt that could not be read is typed, and one that is doubtful waits to be confirmed', async () => {
  const failed = receiptOf({ reading: { state: 'failed', reason: 'unreadable', fields: null } })
  const doubtful = receiptOf({}, ['date', 'total'])
  const sure = receiptOf()
  open({
    loose: [
      expenseOf({ merchant: null, missing: ['merchant'], receiptId: failed.id }),
      expenseOf({ merchant: 'Taxi Morgenrot', receiptId: doubtful.id, confirmedFields: ['date'] }),
      expenseOf({ merchant: 'Alpenbahn', receiptId: sure.id }),
    ],
    receipts: [failed, doubtful, sure],
  })
  const [first, second] = await lines(WAITING)
  expect(first).toHaveTextContent('Could not be read')
  expect(within(first as HTMLElement).getByRole('link', { name: /^Type it/ })).toBeInTheDocument()
  expect(second).toHaveTextContent('Taxi Morgenrot')
  expect(second).toHaveTextContent('1 field to confirm')
  expect(await line(UNSENT, 'Alpenbahn')).toBeInTheDocument()
})

const NO_KEY = { on: false, state: 'off', keyOf: 'company', keyEnd: null } as const
const SET_UP = 'Finish the set-up: add the AI key'

test('an administrator without the AI key is told first, a first visit included', async () => {
  open({ reading: NO_KEY }, { roles: ['admin'] })
  expect(await screen.findByRole('heading', { level: 2, name: SET_UP })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Add the AI key' })).toHaveAttribute('href', '/settings/reading')
  const headings = within(screen.getByRole('main')).getAllByRole('heading', { level: 2 })
  expect(headings.map((heading) => heading.textContent)).toEqual([SET_UP, 'No expenses yet'])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test.each<[string, Role[], Home['reading']]>([
  ['the installation has the key', ['admin'], { on: true, state: 'working', keyOf: 'installation', keyEnd: null }],
  ['the company has its key', ['admin'], { on: true, state: 'working', keyOf: 'company', keyEnd: 'abcd' }],
  ['the person is an accountant', ['accountant'], NO_KEY],
])('nobody is asked for the AI key when %s', async (_when, roles, reading = {}) => {
  open({ reading }, { roles })
  expect(await screen.findByText('No expenses yet')).toBeInTheDocument()
  expect(screen.queryByText(SET_UP)).not.toBeInTheDocument()
})

const SET_UP_OWN = 'Finish the set-up'

/** What the server says to an administrator of a company in a country, with what it has entered. */
function companyIn(country: string, entered: { taxMode?: string; years?: number; vat?: object[]; mileage?: object[] }) {
  const { taxMode = 'rates', years = null, vat = [], mileage = [] } = entered
  const place = { country, currency: 'KES', timeZone: 'Africa/Nairobi' }
  return {
    'GET /api/companies/current': () => json(place),
    'GET /api/accounting-settings': () => json({ ...place, taxMode, retentionYears: years }),
    'GET /api/vat-rates': () => json({ country: null, own: vat, ownOnOtherDays: [] }),
    'GET /api/mileage/rates': () => json({ rates: mileage, changes: [], country: { options: [], checked: false } }),
  } satisfies Answers
}
const missing = () =>
  within(screen.getByRole('region', { name: SET_UP_OWN }))
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')])
const TAXES = ['Open the tax rates', '/settings/accounting#vat-rates']
const MILEAGE = ['Set a mileage rate', '/settings/mileage']
const PERIOD = ['Enter the period', '/settings/rules#retention']

test('an administrator in Kenya is told all that nobody has entered, with the way to each', async () => {
  open({ reading: NO_KEY }, { roles: ['admin'], more: companyIn('KE', {}) })
  const part = await screen.findByRole('region', { name: SET_UP_OWN })
  expect(part).toHaveTextContent('Reimbear has no rules for Kenya, and guesses nothing.')
  expect(part).toHaveTextContent('Tax rates Nothing is claimed back until an accountant enters them.')
  expect(part).toHaveTextContent('Period for keeping receipts Nothing is erased until you enter it.')
  expect(missing()).toEqual([['Add the AI key', '/settings/reading'], TAXES, MILEAGE, PERIOD])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

const RATE = { id: newId(), vehicleKind: 'car', fromDay: '2026-01-01', perKm: '45' }
const VAT = { id: newId(), label: 'VAT', rate: 1600, from: '2026-01-01', until: null }

test.each([
  ['its taxes are as printed', { taxMode: 'printed' }, [MILEAGE, PERIOD]],
  ['its rates are entered', { vat: [VAT] }, [MILEAGE, PERIOD]],
  ['a mileage rate is set', { mileage: [RATE] }, [TAXES, PERIOD]],
  [
    'a mileage rate was taken back',
    { mileage: [RATE, { ...RATE, fromDay: '2026-01-02', perKm: null }], years: 7 },
    [TAXES, MILEAGE],
  ],
])('a company in Kenya is asked only for what is still missing when %s', async (_when, entered, left) => {
  open({}, { roles: ['admin'], more: companyIn('KE', entered) })
  await screen.findByRole('region', { name: SET_UP_OWN })
  expect(missing()).toEqual(left)
})

test.each<{ when: string; roles: Role[]; answers: Answers; isAsked: boolean }>([
  {
    when: 'all is entered in Kenya',
    roles: ['admin'],
    answers: companyIn('KE', { vat: [VAT], mileage: [RATE], years: 7 }),
    isAsked: true,
  },
  { when: 'the person is an employee in Kenya', roles: ['employee'], answers: companyIn('KE', {}), isAsked: false },
  { when: 'the company is in Switzerland', roles: ['admin'], answers: companyIn('CH', {}), isAsked: false },
])('nothing is said to be missing when $when', async ({ roles, answers, isAsked }) => {
  const { calls } = open({}, { roles, more: answers })
  expect(await screen.findByText('No expenses yet')).toBeInTheDocument()
  await waitFor(() => expect(calls.some(({ key }) => key === 'GET /api/vat-rates')).toBe(isAsked))
  expect(screen.queryByRole('region', { name: SET_UP_OWN })).not.toBeInTheDocument()
})

test('a company in Switzerland without the AI key is told of the key alone, as before', async () => {
  const { calls } = open({ reading: NO_KEY }, { roles: ['admin'], more: companyIn('CH', {}) })
  expect(await screen.findByRole('region', { name: SET_UP })).toBeInTheDocument()
  expect(screen.queryByText(SET_UP_OWN)).not.toBeInTheDocument()
  expect(calls.map(({ key }) => key)).not.toContain('GET /api/mileage/rates')
})

test('what a person gets back says where it goes, what is taken off and what comes later', async () => {
  const taken = reportOf({
    title: 'Taxi Morgenrot',
    single: true,
    state: 'reviewed',
    reversesId: newId(),
    total: -2400,
    expenses: [expenseOf({ kind: 'reversal', amount: -2400 })],
  })
  open({
    reports: [
      reportOf({ title: 'Osaka trade fair', state: 'approved', expenses: [expenseOf()] }),
      reportOf({ title: 'Bern', state: 'submitted', expenses: [expenseOf()], waitingFor: ['Mia Keller'] }),
      taken,
    ],
    owed: 64_174,
    account: { confirmed: ACCOUNT, pending: null, refused: null, held: null },
  })
  const owed = await screen.findByRole('region', { name: 'You get back' })
  expect(owed).toHaveTextContent('CHF 641.74')
  expect(owed).toHaveTextContent('It goes to your account ending in 2957.')
  expect(owed).toHaveTextContent('CHF 24.00 is taken off: accounting took back Taxi Morgenrot.')
  await waitFor(() => expect(owed).toHaveTextContent('CHF 23.50 more once Mia Keller has approved what you sent.'))
  expect(await line(SENT, 'Taxi Morgenrot')).toHaveTextContent('Accounting deducts this amount')
})

test.each<[string, Home['account'], string]>([
  [
    'waits',
    { confirmed: ACCOUNT, pending: { ...ACCOUNT, ibanEnd: '4411' }, refused: null, held: null },
    'Your account ending in 4411 has to be',
  ],
  ['is missing', { confirmed: null, pending: null, refused: null, held: null }, 'Add your bank account'],
  [
    'is on hold',
    { confirmed: null, pending: null, refused: null, held: ACCOUNT },
    'Accounting does not know which of your accounts is right',
  ],
])('an account that %s is named beside the amount', async (_what, account, text) => {
  open({
    reports: [reportOf({ state: 'approved', expenses: [expenseOf()] })],
    owed: 2350,
    ...(account && { account }),
  })
  expect(await screen.findByRole('region', { name: 'You get back' })).toHaveTextContent(text)
})

test('what is on its way comes in the order of the way, with what was paid in another currency', async () => {
  const osaka = [
    expenseOf({ currency: 'JPY', currencyDigits: 0, amount: 97_400, companyAmount: 51_000 }),
    expenseOf({ amount: 1800 }),
  ]
  const lunch = expenseOf({ merchant: 'Harbor Diner', currency: 'USD', amount: 6771, companyAmount: 5986 })
  open({
    reports: [
      reportOf({ title: 'Basel', state: 'reimbursed', expenses: [expenseOf()] }),
      reportOf({ title: 'Osaka', state: 'exported', expenses: osaka }),
      reportOf({ single: true, state: 'submitted', expenses: [lunch], waitingFor: ['Mia Keller', 'Jonas Weber'] }),
    ],
  })
  const items = await lines(SENT)
  expect(items.map((item) => within(item).getByRole('link').textContent)).toEqual(['Harbor Diner', 'Osaka', 'Basel'])
  expect(items[0]).toHaveTextContent('USD 67.71')
  await waitFor(() => expect(items[0]).toHaveTextContent('Mia Keller or Jonas Weber has it'))
  expect(items[1]).toHaveTextContent('incl. JPY 97,400')
  expect(items[1]).toHaveTextContent('5 March, 2 expenses')
  expect(items[2]).toHaveTextContent('Reimbursed')
})

test('an amount has a line of its own on a phone when it is long, also one that was paid in another currency', async () => {
  const alone = (title: string, input: object) =>
    reportOf({ title, single: true, state: 'submitted', expenses: [expenseOf({ merchant: title, ...input })] })
  const inYen = { currency: 'JPY', currencyDigits: 0, amount: 97_400, companyAmount: 51_000 }
  const inRupiah = { currency: 'IDR', amount: 1_234_567_890_100, companyAmount: 61_728_400 }
  const inBoth = [expenseOf(inYen), expenseOf({ currency: 'USD', amount: 1_234_56, companyAmount: 1_100_00 })]
  open({
    reports: [
      alone('Short', { amount: 2350 }),
      alone('Yen', inYen),
      alone('Rupiah', inRupiah),
      reportOf({ title: 'Two currencies', state: 'submitted', expenses: inBoth }),
      alone('Much at home', { amount: 1_234_567_800 }),
    ],
  })
  const items = await lines(SENT)
  const isLong = Object.fromEntries(
    items.map((item) => [within(item).getByRole('link').textContent, item.dataset.long !== undefined]),
  )
  expect(isLong).toEqual({
    ...{ Short: false, Yen: false },
    ...{ Rupiah: true, 'Two currencies': true, 'Much at home': true },
  })
})

test('while nothing is owed, no amount stands in large: a sentence says what is on its way', async () => {
  const bern = reportOf({ title: 'Bern', state: 'submitted', expenses: [expenseOf()], waitingFor: ['Mia Keller'] })
  open({ reports: [bern], account: { confirmed: ACCOUNT, pending: null, refused: null, held: null } })
  const owed = await screen.findByRole('region', { name: 'You get back' })
  await waitFor(() => expect(owed).toHaveTextContent('CHF 23.50 once Mia Keller has approved what you sent.'))
  expect(owed).toHaveTextContent('It goes to your account ending in 2957.')
  expect(owed).not.toHaveTextContent(/0\.00|more/)
})

test('several people who approve are not named in the amount that is on its way', async () => {
  const waiting = (name: string) => reportOf({ state: 'submitted', expenses: [expenseOf()], waitingFor: [name] })
  open({ reports: [waiting('Mia Keller'), waiting('Jonas Weber')] })
  await screen.findByText(/Jonas Weber has it/)
  const owed = screen.getByRole('region', { name: 'You get back' })
  expect(owed).toHaveTextContent('CHF 47.00 once what you sent is approved.')
})

test('while nothing is owed, what was taken off is still said', async () => {
  const taxi = reportOf({ title: 'Taxi Morgenrot', state: 'exported', expenses: [expenseOf()] })
  const taken = [expenseOf({ kind: 'reversal', amount: -2350 })]
  open({
    reports: [taxi, reportOf({ title: 'Taxi Morgenrot', state: 'exported', reversesId: taxi.id, expenses: taken })],
  })
  const owed = await screen.findByRole('region', { name: 'You get back' })
  expect(owed).toHaveTextContent('Nothing at the moment. CHF 23.50 is taken off: accounting took back Taxi Morgenrot.')
  expect(owed).not.toHaveTextContent('0.00')
})

test('neither what accounting took back nor the entry that does it is said to be paid next', async () => {
  const taxi = reportOf({ title: 'Taxi Morgenrot', state: 'exported', expenses: [expenseOf()] })
  open({
    reports: [
      taxi,
      reportOf({ title: 'Reversal of the taxi', state: 'exported', reversesId: taxi.id, expenses: [expenseOf()] }),
      reportOf({ title: 'Bern', state: 'exported', expenses: [expenseOf()] }),
    ],
  })
  expect(await line(SENT, 'Taxi Morgenrot')).toHaveTextContent('Taken back by accounting')
  expect(await line(SENT, 'Taxi Morgenrot')).not.toHaveTextContent('The payment is next')
  // It was never sent or approved, so it has no way behind it.
  const entry = await line(SENT, 'Reversal of the taxi')
  expect(entry).toHaveTextContent('Accounting deducts this amount')
  expect(entry).not.toHaveTextContent(/The payment is next|Exported/)
  expect(await line(SENT, 'Bern')).toHaveTextContent('The payment is next')
})

test('older ones that were paid come when they are asked for', async () => {
  const reports = Array.from({ length: 14 }, (_, index) =>
    reportOf({ title: `Trip ${index}`, state: 'reimbursed', expenses: [expenseOf()] }),
  )
  open({ reports })
  expect(await lines(SENT)).toHaveLength(10)
  fireEvent.click(screen.getByRole('button', { name: 'Show older ones' }))
  await waitFor(async () => expect(await lines(SENT)).toHaveLength(14))
  expect(screen.queryByRole('button', { name: 'Show older ones' })).not.toBeInTheDocument()
})

test('a page that the server refuses says why, and asks again', async () => {
  let isAway = true
  const answers = homeAnswers({ loose: [expenseOf()] })
  open(
    {},
    {
      more: {
        ...answers,
        'GET /api/expenses': (body, request) =>
          isAway ? json({ code: 'RATE_LIMITED' }, 429) : answers['GET /api/expenses'](body, request),
      },
    },
  )
  const retry = await screen.findByRole('button', { name: 'Try again' })
  isAway = false
  fireEvent.click(retry)
  expect(await lines(UNSENT)).toHaveLength(1)
})

test('the page speaks the language of the person', async () => {
  await i18n.changeLanguage('de')
  open({
    loose: [expenseOf({ missing: ['categoryId'] }), expenseOf({ merchant: 'Alpenbahn' })],
    reports: [reportOf({ title: 'Bern', state: 'submitted', expenses: [expenseOf()], waitingFor: ['Mia Keller'] })],
  })
  expect(await screen.findByRole('heading', { level: 2, name: 'Wartet auf Sie' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Senden: Alpenbahn' })).toBeInTheDocument()
  expect(screen.getByText('Gesendet')).toBeInTheDocument()
})
