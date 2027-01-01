import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import type { SentExpense, Waiting } from './reports.ts'
import {
  answersFor,
  BERN,
  bern,
  comment,
  DINER,
  diner,
  elena,
  expenseOf,
  LUNCH,
  luc,
  lunch,
  mia,
  TRAM,
  tram,
  waiting,
  whole,
  ZURICH,
  zurich,
} from './testReports.ts'

// The days of the samples are of this year.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-20T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

const ALL = [bern, diner, zurich]

/** Opens the page for a manager. `queue` is what waits, which a test can change as the server would. */
function open(reports: Waiting[] = ALL, more: Parameters<typeof mockApi>[0] = {}, address = '/approvals') {
  const queue = { reports }
  const { calls } = mockApi({ ...answersFor(() => queue.reports), ...more })
  const app = renderApp(address)
  const leave = (...ids: string[]) => {
    queue.reports = queue.reports.filter(({ id }) => !ids.includes(id))
  }
  const sent = (key: string) => calls.filter((call) => call.key === key).map(({ body }) => body)
  return { ...app, user: userEvent.setup(), queue, leave, sent, calls }
}

const line = async (name: string) => {
  const link = await screen.findByRole('link', { name })
  return link.closest('li') as HTMLElement
}
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const main = () => screen.getByRole('main')
const press = (name: string | RegExp) => screen.findByRole('button', { name })
const decided = (id: string, state = 'approved', level = 1) => json({ id, state, level, version: 9 })

test('what waits has one line each, apart where something was found', async () => {
  open([bern, diner, waiting({ ...zurich, actingFor: elena, level: 2 })])
  expect(await line('Bern customer day')).toHaveTextContent(/Luc Morel, 3 expenses, sent on 10 March.*CHF\s124\.50/)
  expect(await line('Lantern Street Diner')).toHaveTextContent('Luc Morel, one expense, sent on 10 March')

  const ready = within(screen.getByRole('list', { name: 'Nothing flagged' }))
  expect(ready.getAllByRole('checkbox')).toHaveLength(2)
  const flagged = within(screen.getByRole('list', { name: 'Look before you approve' }))
  expect(flagged.queryByRole('checkbox')).not.toBeInTheDocument()
  const look = flagged.getByRole('listitem')
  for (const words of ['Above the limit', 'Changed by hand', 'For Elena Bianchi', 'Second approval']) {
    expect(look).toHaveTextContent(words)
  }
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('what was paid in other currencies stands with the total', async () => {
  const osaka = waiting({ id: DINER, title: 'Osaka trade fair', totals: [{ currency: 'JPY', amount: 48_000 }] })
  const mixed = [
    { currency: 'CHF', amount: 5200 },
    { currency: 'EUR', amount: 1800 },
    { currency: 'JPY', amount: 4900 },
  ]
  open([bern, osaka, waiting({ ...zurich, totals: mixed })])
  expect(await line('Osaka trade fair')).toHaveTextContent(/CHF\s124\.50 JPY\s48,000$/)
  expect(await line('Zurich client visit')).toHaveTextContent(/CHF\s67\.70 incl\. EUR\s18\.00 incl\. JPY\s4,900$/)
  expect(await line('Bern customer day')).toHaveTextContent(/CHF\s124\.50$/)
})

test('a line with many flags names two, and says the others to those who ask', async () => {
  const kinds = ['limit', 'duplicate', 'vat-differs', 'typed-by-hand'] as const
  open([waiting({ ...zurich, findings: kinds.map((kind) => ({ kind, level: 'warn', count: 1 })) })])
  expect(await line('Zurich client visit')).toHaveTextContent('+2')
  expect(screen.getByTitle('VAT to check, Typed by hand')).toBeInTheDocument()
})

test('with nothing to decide the page says so', async () => {
  open([])
  expect(await screen.findByRole('heading', { name: 'Nothing left to approve' })).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a refusal is told by its code, and can be asked again', async () => {
  let isDown = true
  const { user } = open(ALL, {
    'GET /api/approvals': () =>
      isDown ? json({ code: 'RATE_LIMITED', retryAfter: 9 }, 429) : json({ reports: [bern], next: null }),
  })
  expect(await within(await screen.findByRole('main')).findByRole('alert')).toHaveTextContent(/too many|wait/i)
  isDown = false
  await user.click(await press('Try again'))
  expect(await line('Bern customer day')).toBeInTheDocument()
})

test('a long queue is read to its end', async () => {
  open([], {
    'GET /api/approvals': (_body, request) =>
      new URL(request.url).searchParams.get('before') === 'cursor'
        ? json({ reports: [diner], next: null })
        : json({ reports: [bern], next: 'cursor' }),
  })
  expect(await line('Bern customer day')).toBeInTheDocument()
  expect(await line('Lantern Street Diner')).toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'Approvals 2 waiting' })).toBeInTheDocument()
})

test('only what nothing was found in is approved together, and what fails stays with its own reason', async () => {
  const basel = waiting({ id: ZURICH.replace(/3$/, '4'), title: 'Basel fair', total: 1000 })
  const lyon = waiting({ id: ZURICH.replace(/3$/, '5'), title: 'Lyon supplier', total: 2000 })
  const codes: Record<string, string | null> = {
    [BERN]: null,
    [DINER]: null,
    [basel.id]: 'CHANGED_MEANWHILE',
    [lyon.id]: 'ALREADY_DECIDED',
  }
  const { user, sent, leave } = open([bern, diner, basel, lyon, zurich], {
    'POST /api/approvals/approve': (body) => {
      leave(BERN, DINER, lyon.id)
      const { reports } = body as { reports: { id: string }[] }
      return json({ results: reports.map(({ id }) => ({ id, code: codes[id] })) })
    },
  })
  await line('Bern customer day')
  expect(await press('Approve')).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(screen.getByText(/CHF\s207\.99 in total/)).toBeInTheDocument()
  await user.click(await press('Approve 3 reports and 1 expense'))

  expect(await screen.findByText('Not everything was approved')).toBeInTheDocument()
  expect(sent('POST /api/approvals/approve')).toEqual([
    { reports: [bern, diner, basel, lyon].map(({ id, version }) => ({ id, version })) },
  ])
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Bern customer day' })).not.toBeInTheDocument())
  expect(screen.queryByRole('link', { name: 'Lantern Street Diner' })).not.toBeInTheDocument()
  expect(await line('Basel fair')).toHaveTextContent('This was changed since you opened it.')
  // It waits for nobody any more: there is nothing to open or to tick.
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Lyon supplier' })).not.toBeInTheDocument())
  const gone = screen.getByText('Lyon supplier').closest('li') as HTMLElement
  expect(gone).toHaveTextContent('Someone has already decided on this.')
  expect(within(gone).queryByRole('checkbox')).not.toBeInTheDocument()
  expect(await press('Approve')).toBeDisabled()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('when the answer is lost nothing is shown as approved, and the ticks stay', async () => {
  const { user } = open([bern], {
    'POST /api/approvals/approve': () => Response.error() as Response,
  })
  await line('Bern customer day')
  await user.click(screen.getByRole('checkbox', { name: 'Select Bern customer day' }))
  await user.click(await press('Approve 1 report'))
  expect(
    await within(screen.getByRole('region', { name: 'Notifications' })).findAllByText(/Something went wrong/),
  ).not.toHaveLength(0)
  expect(await line('Bern customer day')).toBeInTheDocument()
  expect(await press('Approve 1 report')).toBeEnabled()
  expect(screen.getByRole('checkbox', { name: 'Select Bern customer day' })).toBeChecked()
})

test('the keys work on the line that has the focus, and nowhere else', async () => {
  const { user, sent, leave, location } = open(ALL, {
    'POST /api/approvals/approve': () => {
      leave(BERN)
      return json({ results: [{ id: BERN, code: null }] })
    },
  })
  const link = (name: string) => screen.getByRole('link', { name })
  await line('Bern customer day')
  await user.keyboard('a')
  expect(sent('POST /api/approvals/approve')).toEqual([])

  link('Bern customer day').focus()
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(link('Zurich client visit')).toHaveFocus()
  await user.keyboard('{ArrowDown}{ArrowUp}{ArrowUp}')
  expect(link('Bern customer day')).toHaveFocus()
  await user.keyboard('{Control>}a{/Control}')
  fireEvent.keyDown(link('Bern customer day'), { key: 'a', repeat: true })
  expect(sent('POST /api/approvals/approve')).toEqual([])
  await user.keyboard('a')
  await waitFor(() => expect(link('Lantern Street Diner')).toHaveFocus())
  expect(sent('POST /api/approvals/approve')).toEqual([{ reports: [{ id: BERN, version: 3 }] }])

  // Something was found in this one: it has to be read first.
  link('Zurich client visit').focus()
  await user.keyboard('a')
  expect(await heading('Zurich client visit')).toHaveFocus()
  expect(location()).toBe(`/approvals?report=${ZURICH}`)
  expect(sent('POST /api/approvals/approve')).toHaveLength(1)
})

test('R on a line opens it and asks for the reason', async () => {
  const { user } = open()
  await line('Bern customer day')
  screen.getByRole('link', { name: 'Bern customer day' }).focus()
  await user.keyboard('r')
  expect(await screen.findByRole('dialog', { name: 'Refuse this report?' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Reason' })).toHaveFocus()
})

test('a report opens at the first expense in which something was found, with its receipt and its comments', async () => {
  const receipt = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f3001'
  const { user } = open(ALL, {
    [`GET /api/reports/${ZURICH}`]: () =>
      json(whole(zurich, { expenses: [tram, { ...lunch, receiptId: receipt }], comments: [comment('Two days.')] })),
    [`GET /api/receipts/${receipt}`]: () =>
      json({
        id: receipt,
        name: 'lunch.jpg',
        preview: { state: 'ready', error: null, pages: [{ width: 800, height: 1600 }], pageCount: 1 },
        reading: null,
      }),
    [`GET /api/receipts/${receipt}/pages/1`]: () => new Response('a picture'),
  })
  await user.click(await screen.findByRole('link', { name: 'Zurich client visit' }))
  expect(await heading('Zurich client visit')).toHaveFocus()
  const detail = within(await screen.findByRole('region', { name: 'Zunfthaus am Bach' }))
  expect(await detail.findByRole('img', { name: 'Receipt lunch.jpg' })).toBeInTheDocument()
  expect(detail.getByText(/The limit is CHF\s30\.00/)).toBeInTheDocument()
  expect(detail.getByText('It was the only free table.')).toBeInTheDocument()

  const said = () => screen.getByRole('region', { name: /^Comments on/ })
  expect(said()).toHaveTextContent('Our client chose the place.')
  expect(said()).not.toHaveTextContent('Two tickets, there and back.')
  expect(screen.getByRole('region', { name: 'About the whole report' })).toHaveTextContent('Two days.')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  const list = within(screen.getByRole('list', { name: 'Expenses of this report' }))
  expect(list.getByRole('button', { name: 'Zunfthaus am Bach' })).toHaveAttribute('aria-current', 'true')
  await user.click(list.getByRole('button', { name: 'Trambahn Nord' }))
  expect(await screen.findByRole('region', { name: 'Trambahn Nord' })).toHaveTextContent('There is no receipt.')
  expect(said()).toHaveTextContent('Two tickets, there and back.')
})

test('a field that was changed or typed by hand says so beside it, with what was read', async () => {
  open(ALL, {}, `/approvals?report=${ZURICH}`)
  const detail = within(await screen.findByRole('region', { name: 'Zunfthaus am Bach' }))
  const field = (name: string) => detail.getByText(name).nextElementSibling as HTMLElement
  expect(field('Amount paid')).toHaveTextContent(/^CHF\s62\.50.*Changed by hand.*Read on the receipt: CHF\s52\.50$/)
  expect(field('Merchant')).toHaveTextContent(/^Zunfthaus am Bach.*Typed by hand.*Nothing was read here$/)
  expect(field('Date')).toHaveTextContent('9 March')
  expect(field('Date')).not.toHaveTextContent('by hand')
  expect(await waitFor(() => field('Category'))).toHaveTextContent('Meals')
  // A tax of the own country has the name that it has on the page of the report. Those of another country are taxes.
  expect(field('VAT')).toHaveTextContent(/^8\.1%: CHF\s4\.68$/)
})

test('a merchant with two names has the one in Latin letters first, as in the review', async () => {
  const bar = expenseOf({ merchant: '居酒屋 あおい灯り', merchantLatin: 'Aoi Akari' })
  const answers = { [`GET /api/reports/${ZURICH}`]: () => json(whole(zurich, { expenses: [bar] })) }
  open(ALL, answers, `/approvals?report=${ZURICH}`)
  expect(await screen.findByRole('region', { name: 'Aoi Akari (居酒屋 あおい灯り)' })).toBeInTheDocument()
})

test('what was read is written as it is elsewhere: the day, the country, the money and the taxes', async () => {
  const fields = [
    { field: 'spentOn', read: '2026-03-08', sent: '2026-03-09' },
    { field: 'country', read: 'AT', sent: 'JP' },
    { field: 'currency', read: 'EUR', sent: 'JPY' },
    { field: 'amount', read: '12.50', sent: '1250' },
    { field: 'taxes', read: '10% 1.14', sent: '' },
  ]
  const osaka = expenseOf({
    ...{ country: 'JP', currency: 'JPY', amount: 1250, companyAmount: 680, lines: [], taxes: [] },
    ...{ rate: '0.0054', rateSource: 'ecb', rateDay: '2026-03-09' },
    findings: [
      {
        kind: 'differs-from-reading',
        level: 'warn',
        rule: null,
        detail: { fields },
        otherExpenseId: null,
        explanation: null,
      },
    ],
  })
  open(
    ALL,
    { [`GET /api/reports/${ZURICH}`]: () => json(whole(zurich, { expenses: [osaka] })) },
    `/approvals?report=${ZURICH}`,
  )
  const detail = within(await screen.findByRole('region', { name: 'Zunfthaus am Bach' }))
  const field = (name: string) => detail.getByText(name).nextElementSibling as HTMLElement
  expect(field('Date')).toHaveTextContent('Read on the receipt: 8 March')
  expect(field('Country')).toHaveTextContent(/^Japan.*Read on the receipt: Austria$/)
  expect(field('Amount paid')).toHaveTextContent(/JPY\s1,250.*Read on the receipt: EUR\s12\.50/)
  expect(field('Taxes')).toHaveTextContent(/^None.*Read on the receipt: 10%: EUR\s1\.14$/)
  expect(detail.getByText(/at CHF.0\.0054.*9 March.*European Central Bank/)).toBeInTheDocument()
})

test('a decision leads to the next one, and the menu counts again', async () => {
  const { user, sent, leave, location } = open(ALL, {
    [`POST /api/approvals/${BERN}/approve`]: () => {
      leave(BERN)
      return decided(BERN)
    },
  })
  expect(await screen.findByRole('link', { name: 'Approvals 3 waiting' })).toBeInTheDocument()
  await user.click(await screen.findByRole('link', { name: 'Bern customer day' }))
  await user.click(await press('Approve report'))
  expect(await heading('Lantern Street Diner')).toHaveFocus()
  expect(location()).toBe(`/approvals?report=${DINER}`)
  // The version is the one of the report that was read.
  expect(sent(`POST /api/approvals/${BERN}/approve`)).toEqual([{ version: 3 }])
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent(/CHF\s124\.50 goes to accounting/)
  expect(await screen.findByRole('link', { name: 'Approvals 2 waiting' })).toBeInTheDocument()
})

test('the last decision leaves nothing, and a first approval says that a second one is needed', async () => {
  const { user, leave, location } = open([bern], {
    [`POST /api/approvals/${BERN}/approve`]: () => {
      leave(BERN)
      return decided(BERN, 'submitted', 2)
    },
  })
  await user.click(await screen.findByRole('link', { name: 'Bern customer day' }))
  await user.click(await press('Approve report'))
  expect(await screen.findByRole('heading', { name: 'Nothing left to approve' })).toBeInTheDocument()
  expect(location()).toBe('/approvals')
  expect(await heading('Approvals')).toHaveFocus()
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent(/now needs a second approval/)
})

test.each([
  ['Refuse', 'refuse', 'Refuse this report?', 'Reason', 'Refuse report'],
  ['Ask for a correction', 'ask-correction', 'What has to change?', 'Message to Luc Morel', 'Send back'],
])('%s needs a reason, which its owner gets', async (action, route, title, label, confirm) => {
  let answers = [() => json({ code: 'UNKNOWN' }, 500), () => decided(BERN, 'draft')]
  const key = `POST /api/approvals/${BERN}/${route}`
  const { user, sent, leave } = open(ALL, {
    [key]: () => {
      const [next, ...rest] = answers
      answers = rest
      if (rest.length === 0) leave(BERN)
      return (next as () => Response)()
    },
  })
  await user.click(await screen.findByRole('link', { name: 'Bern customer day' }))
  await user.click(await press(action))
  const dialog = within(await screen.findByRole('dialog', { name: title }))
  const field = dialog.getByRole('textbox', { name: label })
  await user.type(field, '  ')
  await user.click(dialog.getByRole('button', { name: confirm }))
  expect(field).toBeInvalid()
  expect(field).toHaveFocus()
  expect(field).toHaveAccessibleDescription(/A reason is missing\./)
  expect(sent(key)).toEqual([])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  await user.clear(field)
  await user.type(field, 'The hotel is missing.')
  await user.click(dialog.getByRole('button', { name: confirm }))
  // The answer failed: what was written stays.
  expect(await dialog.findByText(/Something went wrong/)).toBeInTheDocument()
  expect(field).toHaveValue('The hotel is missing.')
  await user.click(dialog.getByRole('button', { name: confirm }))
  expect(await heading('Lantern Street Diner')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(sent(key).at(-1)).toEqual({ version: 3, reason: 'The hotel is missing.' })
})

test('when someone was faster, the queue comes back and says so', async () => {
  const { user, leave } = open([bern, diner], {
    [`POST /api/approvals/${BERN}/approve`]: () => {
      leave(BERN)
      return json({ code: 'ALREADY_DECIDED' }, 409)
    },
  })
  await user.click(await screen.findByRole('link', { name: 'Bern customer day' }))
  await user.click(await press('Approve report'))
  expect(await screen.findByText(/no longer waits for you/)).toBeInTheDocument()
  expect(await line('Lantern Street Diner')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Bern customer day' })).not.toBeInTheDocument()
})

test('a report that changed is read again before it is approved', async () => {
  let version = 3
  const scrolled: (string | null)[] = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.textContent)
  }
  const { user, sent } = open([bern], {
    [`GET /api/reports/${BERN}`]: () => json(whole(bern, { version })),
    [`POST /api/approvals/${BERN}/approve`]: (body) =>
      (body as { version: number }).version === 4 ? decided(BERN) : json({ code: 'CHANGED_MEANWHILE' }, 409),
  })
  await user.click(await screen.findByRole('link', { name: 'Bern customer day' }))
  await press('Approve report')
  version = 4
  await user.click(await press('Approve report'))
  expect(await within(main()).findByText(/This was changed since you opened it/)).toBeInTheDocument()
  // Whoever is further down the page sees it before they press again.
  expect(scrolled.at(-1)).toMatch(/This was changed since you opened it/)
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  await user.click(await press('Approve report'))
  expect(await screen.findByText('Report approved')).toBeInTheDocument()
  expect(sent(`POST /api/approvals/${BERN}/approve`)).toEqual([{ version: 3 }, { version: 4 }])
})

test('whoever decides for someone away, and after a first approval, is told so', async () => {
  const second = waiting({ actingFor: elena, level: 2 })
  const first = {
    ...{ round: 1, level: 1 as const, decision: 'approved' as const, by: { userId: 'nina', name: 'Nina Roth' } },
    ...{ actingFor: null, reason: null, at: '2026-03-12T09:00:00.000Z' },
  }
  open(
    [second],
    { [`GET /api/reports/${BERN}`]: () => json(whole(second, { approvals: [first] })) },
    `/approvals?report=${BERN}`,
  )
  await press('Approve report')
  expect(main()).toHaveTextContent('You decide for Elena Bianchi, who is away.')
  expect(main()).toHaveTextContent('Nina Roth approved this report on 12 March')
})

test('an expense that was sent on its own opens without a list, and nothing calls it a report', async () => {
  open([diner], {}, `/approvals?report=${DINER}`)
  expect(await press('Approve expense')).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Expenses of this report' })).not.toBeInTheDocument()
  expect(await screen.findByRole('region', { name: 'Comments on Lantern Street Diner' })).toBeInTheDocument()
  expect(main()).not.toHaveTextContent(/report/i)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a trip needs no receipt, and says from where to where', async () => {
  const drive = expenseOf({
    ...{ kind: 'mileage', merchant: null, lines: [] },
    trip: { vehicleId: 'v', from: 'Zurich', to: 'Winterthur', metres: 48_500, measured: null },
  })
  open(
    [bern],
    { [`GET /api/reports/${BERN}`]: () => json(whole(bern, { expenses: [drive] })) },
    `/approvals?report=${BERN}`,
  )
  const detail = await screen.findByRole('region', { name: 'Zurich – Winterthur' })
  expect(detail).toHaveTextContent('A trip needs no receipt.')
  expect(detail).toHaveTextContent(/48\.5\skm/)
})

test('a trip in miles says both distances in miles to whoever approves', async () => {
  const fields = [{ field: 'distance' as const, read: '202600', sent: '209215' }]
  const finding = { level: 'warn' as const, rule: null, otherExpenseId: null, explanation: null }
  const way = { vehicleId: 'v', from: 'Albany', to: 'Buffalo', metres: 209_215, hundredthsOfMile: 13_000 }
  const drive = expenseOf({
    ...{ kind: 'mileage', merchant: null, lines: [] },
    trip: { ...way, measured: null },
    findings: [{ ...finding, kind: 'distance-changed', detail: { fields } }],
  })
  open(
    [bern],
    { [`GET /api/reports/${BERN}`]: () => json(whole(bern, { expenses: [drive] })) },
    `/approvals?report=${BERN}`,
  )
  const detail = within(await screen.findByRole('region', { name: 'Albany – Buffalo' }))
  expect(detail.getByText('Distance').nextElementSibling).toHaveTextContent(
    /^130.mi.*Distance changed.*Measured: 125\.89.mi$/,
  )
})

test('a trip whose distance was changed says both distances in kilometres', async () => {
  const fields = [{ field: 'distance' as const, read: '97000', sent: '120500' }]
  const finding = { level: 'warn' as const, rule: null, otherExpenseId: null, explanation: null }
  const drive = expenseOf({
    ...{ kind: 'mileage', merchant: null, lines: [] },
    trip: { vehicleId: 'v', from: 'Zurich', to: 'Winterthur', metres: 120_500, measured: null },
    findings: [{ ...finding, kind: 'distance-changed', detail: { fields } }],
  })
  const other = expenseOf({
    ...{ id: 'e-other', kind: 'mileage', merchant: null, lines: [] },
    trip: { vehicleId: 'v', from: 'Bern', to: 'Thun', metres: 30_000, measured: null },
    findings: [{ ...finding, kind: 'distance-not-measured' }],
  })
  const { user } = open(
    [{ ...bern, flagged: true, findings: [{ kind: 'distance-changed', level: 'warn', count: 1 }] }],
    { [`GET /api/reports/${BERN}`]: () => json(whole(bern, { expenses: [drive, other] })) },
    '/approvals',
  )
  const line = (await screen.findByRole('link', { name: 'Bern customer day' })).closest('li')
  expect(line).toHaveTextContent('Distance changed')
  await user.click(screen.getByRole('link', { name: 'Bern customer day' }))
  const detail = within(await screen.findByRole('region', { name: 'Zurich – Winterthur' }))
  expect(detail.getByText('Distance').nextElementSibling).toHaveTextContent(
    /^120\.5.km.*Distance changed.*Measured: 97.km$/,
  )
  await user.click(screen.getByRole('button', { name: /^Bern – Thun/ }))
  expect(await screen.findByRole('region', { name: 'Bern – Thun' })).toHaveTextContent(
    'This distance was typed by hand and not measured.',
  )
})

test('a comment is written about one expense or about the report, and stays when it cannot be sent', async () => {
  const said = [...lunch.comments]
  let isDown = true
  const { user, sent } = open(
    ALL,
    {
      [`GET /api/reports/${ZURICH}`]: () => json(whole(zurich, { expenses: [tram, { ...lunch, comments: said }] })),
      [`POST /api/reports/${ZURICH}/comments`]: (body) => {
        if (isDown) return json({ code: 'RATE_LIMITED', retryAfter: 60 }, 429)
        const { body: text, expenseId = null } = body as { body: string; expenseId?: string }
        const added = comment(text, { expenseId, by: luc })
        if (expenseId === LUNCH) said.push(added)
        return json(added, 201)
      },
    },
    `/approvals?report=${ZURICH}`,
  )
  const thread = within(await screen.findByRole('region', { name: 'Comments on Zunfthaus am Bach' }))
  const field = thread.getByRole('textbox', { name: 'Write about Zunfthaus am Bach' })
  await user.type(field, 'Who was there?')
  await user.click(thread.getByRole('button', { name: 'Send comment' }))
  await waitFor(() => expect(field).toBeInvalid())
  expect(field).toHaveValue('Who was there?')
  // Another expense and back: what was written is still there.
  await user.click(screen.getByRole('button', { name: 'Trambahn Nord' }))
  await user.click(screen.getByRole('button', { name: 'Zunfthaus am Bach' }))
  const again = within(await screen.findByRole('region', { name: 'Comments on Zunfthaus am Bach' }))
  expect(again.getByRole('textbox')).toHaveValue('Who was there?')
  isDown = false
  await user.click(again.getByRole('button', { name: 'Send comment' }))
  expect(await again.findByText('Who was there?', { selector: 'p' })).toBeInTheDocument()
  expect(again.getByRole('textbox')).toHaveValue('')

  const whole_ = within(screen.getByRole('region', { name: 'About the whole report' }))
  await user.type(whole_.getByRole('textbox'), 'Thank you.')
  await user.click(whole_.getByRole('button', { name: 'Send comment' }))
  await waitFor(() =>
    expect(sent(`POST /api/reports/${ZURICH}/comments`).slice(-2)).toEqual([
      { id: expect.any(String), body: 'Who was there?', expenseId: LUNCH },
      { id: expect.any(String), body: 'Thank you.' },
    ]),
  )
  // The one that was refused first is the same comment, had it arrived after all.
  const [first, second, third] = sent(`POST /api/reports/${ZURICH}/comments`) as { id: string }[]
  expect(second?.id).toBe(first?.id)
  expect(third?.id).not.toBe(first?.id)
})

test('a decision whose answer was lost is one all the same, and shows no error', async () => {
  let state: 'submitted' | 'approved' = 'submitted'
  const mine = { round: 1, level: 1, decision: 'approved', by: mia, actingFor: null, reason: null } as const
  const { user, leave } = open(
    ALL,
    {
      [`GET /api/reports/${BERN}`]: () =>
        json(
          whole(bern, {
            state,
            approvals: state === 'approved' ? [{ ...mine, at: '2026-03-11T09:00:00.000Z' }] : [],
          }),
        ),
      [`POST /api/approvals/${BERN}/approve`]: () => {
        state = 'approved'
        leave(BERN)
        return Response.error()
      },
    },
    `/approvals?report=${BERN}`,
  )
  await user.click(await press('Approve report'))
  // It goes on to the next one, as after any decision.
  expect(await screen.findByRole('heading', { level: 1, name: 'Lantern Street Diner' })).toBeInTheDocument()
  expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument()
})

test('a report that came back and was sent again says who sent it back, and why', async () => {
  const step = { from: 'submitted', reason: null, by: luc, at: '2026-03-09T09:00:00.000Z' } as const
  open(
    ALL,
    {
      [`GET /api/reports/${BERN}`]: () =>
        json(
          whole(bern, {
            round: 2,
            steps: [
              { ...step, round: 1, action: 'submit', to: 'submitted' },
              { ...step, round: 1, action: 'return', to: 'draft', by: elena, reason: 'Which customer?' },
              { ...step, round: 2, action: 'submit', to: 'submitted' },
            ],
          }),
        ),
    },
    `/approvals?report=${BERN}`,
  )
  const told = (await screen.findByText('Elena Bianchi in accounting sent this report back')).closest('[role=status]')
  expect(told).toHaveTextContent('Which customer?')
  expect(told).toHaveTextContent('That was on 9 March. It has been sent again since.')
})

test('in the list of expenses the arrows move, A approves and R asks for the reason', async () => {
  const { user, sent, leave } = open(
    ALL,
    {
      [`POST /api/approvals/${ZURICH}/approve`]: () => {
        leave(ZURICH)
        return decided(ZURICH)
      },
    },
    `/approvals?report=${ZURICH}`,
  )
  const first = await press('Trambahn Nord')
  first.focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('button', { name: 'Zunfthaus am Bach' })).toHaveFocus()
  await user.keyboard('r')
  expect(await screen.findByRole('dialog', { name: 'Refuse this report?' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  // A letter in a field is a letter.
  await user.type(screen.getByRole('textbox', { name: 'Write about the whole report' }), 'a')
  expect(sent(`POST /api/approvals/${ZURICH}/approve`)).toEqual([])
  screen.getByRole('button', { name: 'Zunfthaus am Bach' }).focus()
  await user.keyboard('a')
  await waitFor(() => expect(sent(`POST /api/approvals/${ZURICH}/approve`)).toEqual([{ version: 5 }]))
  expect(await heading('Bern customer day')).toBeInTheDocument()
})

test('going back gives the focus to the line that was open', async () => {
  const { user, router } = open()
  await user.click(await screen.findByRole('link', { name: 'Zurich client visit' }))
  await heading('Zurich client visit')
  await act(() => router.navigate(-1))
  expect(await screen.findByRole('link', { name: 'Zurich client visit' })).toHaveFocus()
})

test('a report that cannot be read leaves nothing to approve blindly', async () => {
  open([bern], { [`GET /api/reports/${BERN}`]: () => json({ code: 'NOT_FOUND' }, 404) }, `/approvals?report=${BERN}`)
  expect(await within(await screen.findByRole('main')).findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Approve report' })).not.toBeInTheDocument()
})

test('the bar of the decision keeps its height clear for the control that takes the focus', async () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64)
  const covered = () => document.documentElement.style.getPropertyValue('--rb-covered-bar')
  const { user } = open([bern], {}, `/approvals?report=${BERN}`)
  await press('Approve report')
  expect(covered()).toBe('64px')
  await user.click(screen.getByRole('link', { name: 'Everything to approve' }))
  expect(covered()).toBe('')
  height.mockRestore()
})

test('an amount that a card was charged says so, for no rate comes with it', async () => {
  const lent = expenseOf({ currency: 'USD', amount: 5820, companyAmount: 4650, rate: null, rateSource: 'card' })
  open(
    [bern],
    { [`GET /api/reports/${BERN}`]: () => json(whole(bern, { expenses: [lent] })) },
    `/approvals?report=${BERN}`,
  )
  expect(await screen.findByText(/^Paid as USD\s58\.20\. What the card was charged counts\.$/)).toBeInTheDocument()
})

test('what was not approved leaves the list with the next decision', async () => {
  const { user, leave } = open([bern, diner], {
    'POST /api/approvals/approve': () => {
      leave(BERN)
      return json({ results: [{ id: BERN, code: 'ALREADY_DECIDED' }] })
    },
    [`POST /api/approvals/${DINER}/approve`]: () => {
      leave(DINER)
      return decided(DINER)
    },
  })
  await line('Bern customer day')
  await user.click(screen.getByRole('checkbox', { name: 'Select Bern customer day' }))
  await user.click(await press('Approve 1 report'))
  expect(await screen.findByText(/^Someone has already decided on this/)).toBeInTheDocument()
  await user.click(await screen.findByRole('link', { name: 'Lantern Street Diner' }))
  await user.click(await press('Approve expense'))
  expect(await screen.findByRole('heading', { name: 'Nothing left to approve' })).toBeInTheDocument()
})

test('a comment does not slip in another version of the report: it is shown, with a warning, before it is approved', async () => {
  const sentAgain = waiting({ version: 5, count: 2, total: 56_664 })
  const dinner = expenseOf({ id: LUNCH, merchant: 'Harbour Grill', amount: 53_332, companyAmount: 53_332 })
  let now = whole(bern)
  const { user, sent, queue } = open(
    [bern],
    {
      [`GET /api/reports/${BERN}`]: () => json(now),
      [`POST /api/reports/${BERN}/comments`]: (body) => json(comment((body as { body: string }).body), 201),
      [`POST /api/approvals/${BERN}/approve`]: (body) =>
        (body as { version: number }).version === 5 ? decided(BERN) : json({ code: 'CHANGED_MEANWHILE' }, 409),
    },
    `/approvals?report=${BERN}`,
  )
  await press('Approve report')
  now = whole(sentAgain, { expenses: [tram, dinner], comments: [comment('Thanks')] })
  queue.reports = [sentAgain]
  const about = within(screen.getByRole('region', { name: 'About the whole report' }))
  await user.type(about.getByRole('textbox'), 'Thanks')
  await user.click(about.getByRole('button', { name: 'Send comment' }))
  expect(await about.findByText('Thanks', { selector: 'p' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Harbour Grill' })).not.toBeInTheDocument()

  await user.click(await press('Approve report'))
  expect(await within(main()).findByText(/This was changed since you opened it/)).toBeInTheDocument()
  expect(sent(`POST /api/approvals/${BERN}/approve`)).toEqual([{ version: 3 }])
  expect(screen.getByRole('button', { name: 'Harbour Grill' })).toBeInTheDocument()
  expect(main()).toHaveTextContent('Luc Morel, 2 expenses, sent on 10 March')
  // The server knows the comment by now: it stands there once.
  expect(about.getAllByText('Thanks', { selector: 'p' })).toHaveLength(1)
})

test('a report that changed before it was opened is not named by what the list knew of it', async () => {
  const { user, queue } = open([bern], {
    [`GET /api/reports/${BERN}`]: () => json(whole(waiting({ version: 5 }))),
  })
  await line('Bern customer day')
  queue.reports = [waiting({ version: 5, count: 7 })]
  await user.click(screen.getByRole('link', { name: 'Bern customer day' }))
  expect(await screen.findByText('Luc Morel, 7 expenses, sent on 10 March')).toBeInTheDocument()
})

test('a tick is for the version that was ticked, and one that changed says that it is ticked no more', async () => {
  const { user, sent, queue } = open([bern, diner], {
    'POST /api/approvals/approve': (body) => {
      const { reports } = body as { reports: { id: string }[] }
      queue.reports = [waiting({ version: 5, total: 56_662 })]
      return json({ results: reports.map(({ id }) => ({ id, code: null })) })
    },
  })
  await line('Bern customer day')
  await user.click(screen.getByRole('checkbox', { name: 'Select Bern customer day' }))
  screen.getByRole('link', { name: 'Lantern Street Diner' }).focus()
  await user.keyboard('a')

  expect(await screen.findByText(/changed since you ticked it/)).toBeInTheDocument()
  const box = screen.getByRole('checkbox', { name: 'Select Bern customer day' })
  expect(box).not.toBeChecked()
  expect(await line('Bern customer day')).toHaveTextContent(/CHF\s566\.62/)
  expect(await press('Approve')).toBeDisabled()

  await user.click(box)
  expect(screen.queryByText(/changed since you ticked it/)).not.toBeInTheDocument()
  await user.click(await press('Approve 1 report'))
  await waitFor(() =>
    expect(sent('POST /api/approvals/approve').at(-1)).toEqual({ reports: [{ id: BERN, version: 5 }] }),
  )
})

const taxi = expenseOf({
  id: LUNCH.replace(/2001$/, '2003'),
  merchant: 'Taxi Seefeld',
  findings: lunch.findings.filter(({ kind }) => kind === 'differs-from-reading'),
})

test.each(['the button', 'the key A'])('every flagged expense is looked at before %s approves', async (means) => {
  const approve = `POST /api/approvals/${ZURICH}/approve`
  const { user, sent } = open(
    ALL,
    {
      [`GET /api/reports/${ZURICH}`]: () => json(whole(zurich, { expenses: [lunch, tram, taxi] })),
      [approve]: () => decided(ZURICH),
    },
    `/approvals?report=${ZURICH}`,
  )
  const show = await press('Show what was flagged')
  expect(screen.getByText('1 flagged expense not looked at yet.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Approve report' })).not.toBeInTheDocument()
  if (means === 'the button') await user.dblClick(show)
  else {
    screen.getByRole('button', { name: 'Zunfthaus am Bach' }).focus()
    await user.keyboard('a')
    expect(screen.getByRole('button', { name: 'Taxi Seefeld' })).toHaveFocus()
  }
  expect(await screen.findByRole('region', { name: 'Taxi Seefeld' })).toHaveTextContent(
    /Read on the receipt: CHF\s52\.50/,
  )
  expect(sent(approve)).toEqual([])
  expect(await press('Approve report')).toBeInTheDocument()
  await user.keyboard('a')
  if (means === 'the button') await user.click(await press('Approve report'))
  await waitFor(() => expect(sent(approve)).toEqual([{ version: 5 }]))
})

test('a meal without guests says that nobody else is named, and nothing else does', async () => {
  const guests = expenseOf({ id: TRAM, merchant: 'Kornblume', attendees: ['Ana Ruiz'] })
  open(ALL, { [`GET /api/reports/${ZURICH}`]: () => json(whole(zurich, { expenses: [lunch, guests] })) })
  await userEvent.click(await line('Zurich client visit').then((one) => within(one).getByRole('link')))
  const alone = await screen.findByRole('region', { name: 'Zunfthaus am Bach' })
  await waitFor(() => expect(alone).toHaveTextContent(/Who took part\s*Nobody else is named/))
  await userEvent.click(await press('Kornblume'))
  expect(await screen.findByRole('region', { name: 'Kornblume' })).toHaveTextContent(/Who took part\s*Ana Ruiz/)
  expect(await screen.findByRole('region', { name: 'Kornblume' })).not.toHaveTextContent('Nobody else')
})

test('what is scrolled off above the window was not looked at', async () => {
  let top = -400
  const box = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(() => new DOMRect(0, top, 390, 300))
  const scrollTo = (next: number) => {
    top = next
    fireEvent.scroll(window)
  }
  open(ALL, {}, `/approvals?report=${ZURICH}`)
  expect(await press('Show what was flagged')).toBeInTheDocument()
  // Its last lines alone do not say what was found.
  scrollTo(-200)
  expect(await press('Show what was flagged')).toBeInTheDocument()
  scrollTo(100)
  expect(await press('Approve report')).toBeInTheDocument()
  box.mockRestore()
})

test('what is higher than the window is looked at once both its ends were on the screen', async () => {
  let top = 100
  const box = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(() => new DOMRect(0, top, 390, window.innerHeight * 2))
  open(ALL, {}, `/approvals?report=${ZURICH}`)
  expect(await press('Show what was flagged')).toBeInTheDocument()
  top = -window.innerHeight - 100
  fireEvent.scroll(window)
  expect(await press('Approve report')).toBeInTheDocument()
  box.mockRestore()
})

test('what was found counts as looked at once it is on the screen', async () => {
  let bottom = 1400
  const box = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(() => new DOMRect(0, bottom - 300, 390, 300))
  open(ALL, {}, `/approvals?report=${ZURICH}`)
  expect(await press('Show what was flagged')).toBeInTheDocument()
  bottom = 500
  fireEvent.scroll(window)
  expect(await press('Approve report')).toBeInTheDocument()
  box.mockRestore()
})

test('what was found, with what was read, comes before the receipt', async () => {
  open(ALL, {}, `/approvals?report=${ZURICH}`)
  const detail = within(await screen.findByRole('region', { name: 'Zunfthaus am Bach' }))
  const receipt = detail.getByText('There is no receipt.')
  const isBefore = (one: HTMLElement) => (one.compareDocumentPosition(receipt) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  expect(isBefore(detail.getByText(/The limit is CHF\s30\.00/))).toBe(true)
  expect(isBefore(detail.getByText(/Read on the receipt: CHF\s52\.50/))).toBe(true)
  expect(isBefore(detail.getByText('Date'))).toBe(false)
})

test('a long list says at its top what has to be looked at, and keeps what is ticked in reach', async () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64)
  const covered = () => document.documentElement.style.getPropertyValue('--rb-covered-bar')
  const { user } = open()
  await line('Bern customer day')
  const below = screen.getByRole('link', { name: 'Look before you approve: 1 report' })
  const title = screen.getByRole('heading', { name: 'Look before you approve' })
  expect(below).toHaveAttribute('href', `#${title.id}`)
  expect(covered()).toBe('')
  const all = screen.getByRole('checkbox', { name: 'Select all' })
  await user.click(all)
  expect(covered()).toBe('64px')
  await user.click(all)
  expect(covered()).toBe('')
  height.mockRestore()
})

test.each([
  [
    { rate: '0.0166', rateSource: 'ec-monthly', rateDay: '2026-02-01', findings: [] },
    /^Paid as EGP\s1,000\.00, at CHF\s0\.0166, the monthly rate of the European Commission for February 2026\.$/,
  ],
  [
    {
      ...{ rate: '0.03', rateSource: 'typed' },
      findings: [
        {
          ...{ kind: 'charged-far-from-rate', level: 'warn', rule: null, otherExpenseId: null, explanation: null },
          detail: { fields: [], official: { rate: '0.0166', day: '2026-02-01', source: 'ec-monthly' } },
        },
      ],
    },
    /away from the monthly rate of the European Commission for February 2026\./,
  ],
] satisfies [Partial<SentExpense>, RegExp][])(
  'a monthly rate has its month, also as what an amount is far from',
  async (paid, text) => {
    const cairo = expenseOf({ currency: 'EGP', amount: 100_000, companyAmount: 1660, ...paid })
    open(
      [bern],
      { [`GET /api/reports/${BERN}`]: () => json(whole(bern, { expenses: [cairo] })) },
      `/approvals?report=${BERN}`,
    )
    expect(await screen.findByText(text)).toBeInTheDocument()
  },
)

test.each([
  ['KWD', '1.284', 1_300, /KWD\s1\.284/],
  ['EUR', '1284.00', 130_000, /EUR\s1,284\.00/],
])(
  'what was read in %s is the decimal text of the server, and nobody has to guess it',
  async (currency, read, sent, shown) => {
    const souk = expenseOf({
      ...{ currency, amount: sent, companyAmount: 4000, rate: null, rateSource: 'card' },
      findings: [
        {
          ...{ kind: 'differs-from-reading', level: 'warn', rule: null, otherExpenseId: null, explanation: null },
          detail: { fields: [{ field: 'amount', read, sent: read }] },
        },
      ],
    })
    open(
      [bern],
      { [`GET /api/reports/${BERN}`]: () => json(whole(bern, { expenses: [souk] })) },
      `/approvals?report=${BERN}`,
    )
    await heading('Bern customer day')
    await waitFor(() => expect(main()).toHaveTextContent(shown))
  },
)
