import type { Role } from '@reimbear/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { held, json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { mockUploads } from '../../../../test/upload-mock.ts'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import type { ReadingStatus } from '../../../expenses/reading/readingRoutes.ts'
import type { ReadingFields } from '../../../expenses/reading/useReading.ts'
import type { Changes, Expense } from './form.ts'

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-03-10T10:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const uuid = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f${end}`
const [MEAL, RECEIPT, SHARPER, STORED] = ['0c01', '0f01', '0f02', '0a09'].map(uuid) as [string, string, string, string]
const [HOTEL, TRAVEL] = ['0c11', '0c12'].map(uuid) as [string, string]
const sure = <T,>(value: T) => ({ value, certain: true })

const VIENNA: ReadingFields = {
  merchant: sure('Gasthaus Zum Blauen Krug'),
  merchantLatin: null,
  country: sure('AT'),
  date: { value: '2026-03-05', certain: false },
  datePrinted: '5.3.26',
  total: sure(6210),
  currency: sure('EUR'),
  taxes: sure([{ label: 'USt', rate: 1000, amount: 565 }]),
  tip: sure(0),
  kind: sure('meal' as const),
  language: 'de',
  categoryId: MEAL,
}
const DRAFT = {
  ...{ id: STORED, version: 1, kind: 'purchase', reportId: null, spentOn: null, datePrinted: null, merchant: null },
  ...{ merchantLatin: null, note: null, categoryId: null, projectId: null, country: 'CH', currency: 'CHF' },
  ...{ currencyDigits: 2, amount: null, tip: null, companyAmount: null, rate: null, rateSource: null, rateDay: null },
  ...{ receiptId: RECEIPT, confirmedFields: [], attendees: [], lines: [], taxes: [], trip: null, missing: [] },
  ...WITHOUT_POLICY,
  wasSent: false,
  findings: [],
} as Expense

type ReadingAnswer = { state: string; reason: string | null; fields: ReadingFields | null } | null
type World = {
  status: ReadingStatus
  reading: ReadingAnswer
  isSeen?: boolean
  roles?: Role[]
  start?: Expense | null
  /** What the answer about the reading waits for. */
  isAsked?: Promise<void>
  /** That answer is a refusal. */
  isDown?: boolean
  /** What the server says of the policy: there is none without this. */
  policy?: () => Response | Promise<Response>
}
const FLIGHT = { level: 'warn', days: 7, travelClass: null }
const POLICY = {
  ...{ isSet: true, changedOn: null, currency: 'CHF', categories: [], team: null },
  rules: {
    meals: { level: 'warn', amounts: [{ country: null, breakfast: 2000, lunch: 3000, dinner: 4500, day: 8000 }] },
    guests: { level: null, amount: null },
    ...{ hotels: { level: 'warn' }, shortFlight: FLIGHT, longFlight: FLIGHT, limits: [] },
  },
  nights: { elsewhere: 18_000, places: 1 },
}
const ON: ReadingStatus = { on: true, provider: 'anthropic' }
const RUNNING = { state: 'running', reason: null, fields: null }
const DONE = { state: 'done', reason: null, fields: VIENNA }

/** A server that reads receipts as the test says, and keeps one expense. */
function serve(world: World) {
  let stored = world.start ?? null
  const api = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: uuid('0c03'), name: 'Ada', email: 'ada@acme.test', locale: 'en' },
        ...{ method: 'password+totp', next: null, ssoCompanyId: null },
      }),
    'GET /api/companies': () =>
      json({
        companies: [{ id: uuid('0a01'), name: 'Acme', roles: world.roles ?? ['employee'], ssoRequired: false }],
      }),
    'GET /api/companies/current': () => json({}),
    'GET /api/accounting-settings': () => json({ country: 'CH', currency: 'CHF' }),
    'GET /api/categories': () =>
      json({
        categories: [
          { id: MEAL, name: 'Meals', kind: 'meal', needsAttendees: true, position: 1, archived: false },
          { id: HOTEL, name: 'Hotels', kind: 'hotel', needsAttendees: false, position: 2, archived: false },
          { id: TRAVEL, name: 'Train and flight', kind: 'train', needsAttendees: false, position: 3, archived: false },
        ],
      }),
    ...(world.policy && { 'GET /api/policy': world.policy }),
    'GET /api/projects': () => json({ projects: [] }),
    'GET /api/rules': () => json({ rules: [] }),
    'GET /api/vat-rates': () => json({ country: { standard: 810, reduced: [380, 260] }, own: [], ownOnOtherDays: [] }),
    'GET /api/reports': () => json({ reports: [] }),
    'GET /api/expenses': () => json({ expenses: [], next: null }),
    'GET /api/reading': async () => {
      await world.isAsked
      return world.isDown ? json({ code: 'RATE_LIMITED' }, 429) : json(world.status)
    },
    'GET /api/people/me': () => json({ manager: null, substitute: null, readingSeen: world.isSeen ?? true }),
    'POST /api/reading/seen': () => new Response(null, { status: 204 }),
    'POST /api/expenses': (body) => {
      stored = { ...DRAFT, ...(body as Partial<Expense>) }
      return json(stored, 201)
    },
  })
  const fetched = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    const [, receiptId] = /^\/api\/receipts\/([0-9a-f-]{36})$/.exec(path) ?? []
    if (receiptId) {
      const preview = { state: 'ready', error: null, pages: [], pageCount: 1 }
      return json({ id: receiptId, name: 'lunch.jpg', preview, reading: world.reading })
    }
    if (path.startsWith('/api/receipts/')) {
      return new Response('a page', { headers: { 'Content-Type': 'image/webp' } })
    }
    if (!/^\/api\/expenses\/[0-9a-f-]{36}$/.test(path)) return fetched(request)
    if (request.method === 'GET') return json(stored)
    const { version, ...changes } = (await request.json()) as Changes & { version: number }
    api.calls.push({ key: 'PATCH /api/expenses/:id', body: changes, company: null })
    stored = { ...(stored as Expense), ...(changes as Partial<Expense>), version: version + 1 }
    return json({ ...stored, dropped: null })
  })
  return { ...api, stored: () => stored }
}

const button = (name: string) => screen.getByRole('button', { name })
const field = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label)
const wait = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))
const person = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
const photo = new File(['a photo'], 'lunch.jpg', { type: 'image/jpeg' })

/** Opens a new expense and adds a receipt, which arrives as the answer to the last upload says. */
const addReceipt = () => addReceiptTo(renderApp('/expenses/new'))

/** The same on a page that is open already. */
async function addReceiptTo(app: ReturnType<typeof renderApp>) {
  const uploads = mockUploads()
  const user = person()
  await screen.findByRole('heading', { name: 'Drop a receipt here' })
  await screen.findByText(/^Your receipt is read for you/)
  await user.upload(app.container.querySelector('input[type=file]') as HTMLInputElement, photo)
  await waitFor(() => expect(uploads).toHaveLength(1))
  const arrive = () => act(async () => uploads[0]?.answer(201, { id: RECEIPT, sameFileAs: null }))
  return { ...app, user, uploads, arrive }
}

async function openStored() {
  const app = renderApp(`/expenses/${STORED}`)
  await screen.findByLabelText('Merchant')
  return { ...app, user: person() }
}

test('the text about what is sent is there before the first receipt, and the server hears of it first', async () => {
  const { calls } = serve({ status: ON, reading: RUNNING, isSeen: false })
  await addReceipt()
  expect(calls.map(({ key }) => key)).toContain('POST /api/reading/seen')
})

test('whoever has seen that text once is not asked again', async () => {
  const { calls } = serve({ status: ON, reading: RUNNING })
  await addReceipt()
  expect(calls.map(({ key }) => key)).not.toContain('POST /api/reading/seen')
})

test('no receipt leaves before the page knows whether receipts are read', async () => {
  let answer = () => {}
  const isAsked = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { calls } = serve({ status: ON, reading: RUNNING, isSeen: false, isAsked })
  const uploads = mockUploads()
  const { container } = renderApp('/expenses/new')
  // The ways on without a receipt are there at once.
  expect(await screen.findByRole('heading', { name: 'No receipt?' })).toBeInTheDocument()
  await wait(3000)
  expect(container.querySelector('input[type=file]')).toBeNull()
  answer()
  expect(await screen.findByText(/^The whole image|^Your receipt is read for you/)).toBeInTheDocument()
  await person().upload(container.querySelector('input[type=file]') as HTMLInputElement, photo)
  await waitFor(() => expect(uploads).toHaveLength(1))
  expect(calls.map(({ key }) => key)).toContain('POST /api/reading/seen')
})

test('when the page cannot know whether receipts are read, a receipt can still be added', async () => {
  const { calls } = serve({ status: ON, reading: RUNNING, isSeen: false, isDown: true })
  const uploads = mockUploads()
  const { container } = renderApp('/expenses/new')
  await screen.findByRole('heading', { name: 'Drop a receipt here' })
  await person().upload(container.querySelector('input[type=file]') as HTMLInputElement, photo)
  await waitFor(() => expect(uploads).toHaveLength(1))
  expect(calls.map(({ key }) => key)).not.toContain('POST /api/reading/seen')
})

test('what is read fills in the empty fields, and never what was typed meanwhile', async () => {
  const world: World = { status: ON, reading: RUNNING }
  const { stored } = serve(world)
  const { user, arrive, container } = await addReceipt()
  await arrive()
  expect(await screen.findByText(/^Reading the receipt/)).toBeInTheDocument()
  // The fields work from the first second.
  await user.type(field('Merchant'), 'Blauer Krug')
  world.reading = DONE
  await wait(2100)
  await waitFor(() => expect(field('Amount')).toHaveValue('62.10'))
  expect(field('Merchant')).toHaveValue('Blauer Krug')
  expect(field('Country')).toHaveValue('AT')
  expect(field('Currency')).toHaveValue('EUR')
  expect(field('Category')).toHaveDisplayValue('Meals')
  expect(field('Name of tax 1')).toHaveValue('USt')
  expect(screen.getByText(/^Changed by hand. On the receipt:/)).toHaveTextContent('Gasthaus Zum Blauen Krug')
  expect(screen.getByText('Whoever approves sees what was read and what you changed.')).toBeInTheDocument()

  // The day was hard to read: a click or a change settles it.
  expect(button('Send')).toBeDisabled()
  await user.click(button('Confirm the date'))
  expect(button('Send')).toBeEnabled()
  await wait(900)
  await waitFor(() =>
    expect(stored()).toMatchObject({ merchant: 'Blauer Krug', amount: 6210, confirmedFields: ['date'] }),
  )
  expect(await axeViolations(container)).toEqual([])
})

test('the date as it is printed and the date that was read are not two lines with one beginning', async () => {
  // Read, but not in time to be filled in: both are offered under the empty field.
  serve({ status: ON, reading: DONE, start: DRAFT })
  renderApp(`/expenses/${STORED}`)
  const place = (await screen.findByLabelText('Date')).closest<HTMLElement>('[data-field]') as HTMLElement
  expect(await within(place).findByText(/^Printed as:/)).toHaveTextContent('Printed as: 5.3.26')
  expect(await within(place).findByText(/^On the receipt:/)).toHaveTextContent('2026')
})

test('a doubtful field that is changed needs no confirmation', async () => {
  const world: World = { status: ON, reading: RUNNING }
  serve(world)
  const { user, arrive } = await addReceipt()
  await arrive()
  world.reading = DONE
  await wait(2100)
  await waitFor(() => expect(field('Date')).toHaveValue('2026-03-05'))
  expect(button('Send')).toBeDisabled()
  await user.clear(field('Date'))
  await user.type(field('Date'), '2026-03-06')
  expect(button('Send')).toBeEnabled()
  expect(screen.getByText(/^Changed by hand. On the receipt: 5 March 2026|^Changed by hand/)).toHaveTextContent('2026')
})

test('a field that was typed before its doubtful reading arrived is settled too', async () => {
  const world: World = { status: ON, reading: RUNNING }
  serve(world)
  const { user, arrive } = await addReceipt()
  await arrive()
  await user.type(field('Date'), '2026-03-06')
  world.reading = DONE
  await wait(2100)
  await waitFor(() => expect(field('Amount')).toHaveValue('62.10'))
  expect(field('Date')).toHaveValue('2026-03-06')
  expect(screen.queryByRole('button', { name: 'Confirm the date' })).not.toBeInTheDocument()
  expect(button('Send')).toBeEnabled()
})

/** A person who does this while the receipt is read, and the page once it was. */
async function whileReading(act: (user: ReturnType<typeof person>) => Promise<void>) {
  const world: World = { status: ON, reading: RUNNING }
  serve(world)
  const { user, arrive } = await addReceipt()
  await arrive()
  await act(user)
  world.reading = DONE
  await wait(2100)
  await waitFor(() => expect(field('Merchant')).toHaveValue('Gasthaus Zum Blauen Krug'))
  return user
}

test('an amount that cannot be read yet is not replaced', async () => {
  const user = await whileReading(async (user) => {
    await user.click(field('Amount'))
    await user.paste('39.90 + tip')
    await user.click(document.body)
  })
  expect(field('Amount')).toHaveValue('39.90 + tip')
  // It was typed beside this currency.
  expect(field('Currency')).toHaveValue('CHF')
  await user.click(button('Use it'))
  expect(field('Amount')).toHaveValue('62.10')
  expect(field('Currency')).toHaveValue('EUR')
})

test('a date that is half typed is not replaced, and stays in doubt', async () => {
  const user = await whileReading(async (user) => {
    await user.type(field('Date'), '12')
    await user.click(document.body)
  })
  expect(field('Amount')).toHaveValue('62.10')
  expect(field('Date')).toHaveValue('')
  expect(button('Send')).toBeDisabled()
  expect(button('Confirm the date')).toBeInTheDocument()
  await user.click(button('Use it'))
  expect(field('Date')).toHaveValue('2026-03-05')
})

test('moving through the date with the keyboard is not typing', async () => {
  await whileReading(async (user) => {
    await user.click(field('Date'))
    await user.keyboard('{ArrowRight}')
    await user.tab()
    await user.click(document.body)
  })
  expect(field('Date')).toHaveValue('2026-03-05')
})

test('the field in which the person is stays empty under their hands, and is offered', async () => {
  const user = await whileReading((user) => user.click(field('Amount')))
  expect(field('Amount')).toHaveFocus()
  expect(field('Amount')).toHaveValue('')
  expect(field('Date')).toHaveValue('2026-03-05')
  expect(button('Fill in the empty fields')).toBeInTheDocument()
  await user.keyboard('30')
  expect(field('Amount')).toHaveValue('30')
  expect(screen.queryByRole('button', { name: 'Fill in the empty fields' })).not.toBeInTheDocument()
})

test('an answer after twenty seconds is offered, and fills in nothing by itself', async () => {
  const world: World = { status: ON, reading: RUNNING }
  serve(world)
  const { user, arrive } = await addReceipt()
  await arrive()
  await wait(21_000)
  expect(await screen.findByText('This takes longer than usual')).toBeInTheDocument()
  world.reading = DONE
  await wait(10_500)
  const fill = await screen.findByRole('button', { name: 'Fill in the empty fields' })
  expect(field('Amount')).toHaveValue('')
  await user.type(field('Merchant'), 'Krug')
  await user.click(fill)
  expect(field('Amount')).toHaveValue('62.10')
  expect(field('Merchant')).toHaveValue('Krug')
  expect(screen.queryByRole('button', { name: 'Fill in the empty fields' })).not.toBeInTheDocument()
})

test('opening an expense whose receipt was read changes nothing until the person asks', async () => {
  const { calls } = serve({ status: ON, reading: DONE, start: DRAFT })
  const { user } = await openStored()
  const fill = await screen.findByRole('button', { name: 'Fill in the empty fields' })
  await wait(2000)
  expect(calls.map(({ key }) => key)).not.toContain('PATCH /api/expenses/:id')
  expect(field('Amount')).toHaveValue('')
  await user.click(fill)
  expect(field('Country')).toHaveValue('AT')
  expect(field('Amount')).toHaveValue('62.10')
  await wait(900)
  await waitFor(() => expect(calls.map(({ key }) => key)).toContain('PATCH /api/expenses/:id'))
})

test('opening an expense confirms nothing that the reading was unsure of', async () => {
  const fields: ReadingFields = {
    ...VIENNA,
    merchant: { value: 'Gasthaus Zum Blauen Krug', certain: false },
    country: { value: 'AT', certain: false },
    currency: { value: 'EUR', certain: false },
  }
  const start = {
    ...{ ...DRAFT, merchant: 'Gasthaus Zum Blauen Krug', country: 'AT', currency: 'EUR', amount: 6210 },
    ...{ spentOn: '2026-03-05', categoryId: MEAL },
  } as Expense
  const { calls } = serve({ status: ON, reading: { ...DONE, fields }, start })
  const { user } = await openStored()
  const questions = ['merchant', 'date', 'country', 'currency'].map((name) => `Confirm the ${name}`)
  await screen.findByRole('button', { name: 'Confirm the country' })
  await wait(2000)
  for (const name of questions) expect(button(name)).toBeInTheDocument()
  expect(screen.queryByText('Confirmed by you')).not.toBeInTheDocument()
  expect(button('Send')).toBeDisabled()
  expect(calls.map(({ key }) => key)).not.toContain('PATCH /api/expenses/:id')

  for (const name of questions) await user.click(button(name))
  expect(button('Send')).toBeEnabled()
})

test('a sharper photo is read again, and its doubts are asked again', async () => {
  const world: World = { status: ON, reading: RUNNING }
  serve(world)
  const { user, uploads, arrive, container } = await addReceipt()
  await arrive()
  world.reading = DONE
  await wait(2100)
  await user.click(await screen.findByRole('button', { name: 'Confirm the date' }))
  world.reading = { ...DONE, fields: { ...VIENNA, total: sure(6270), date: { value: '2026-03-06', certain: false } } }
  await user.click(button('Replace the file'))
  await user.upload(
    container.querySelector('main input[type=file]') as HTMLInputElement,
    new File(['b'], 'b.jpg', { type: 'image/jpeg' }),
  )
  await act(async () => uploads[1]?.answer(201, { id: SHARPER, sameFileAs: null }))
  await waitFor(() => expect(field('Amount')).toHaveValue('62.70'))
  expect(field('Date')).toHaveValue('2026-03-06')
  expect(button('Confirm the date')).toBeInTheDocument()
})

test('a value taken from the first photo answers no doubt about the next one', async () => {
  const world: World = { status: ON, reading: RUNNING }
  serve(world)
  const { user, uploads, arrive, container } = await addReceipt()
  await arrive()
  await user.type(field('Date'), '2026-03-01')
  await user.clear(field('Date'))
  world.reading = DONE
  await wait(2100)
  await user.click(await screen.findByRole('button', { name: 'Use it' }))
  world.reading = { ...DONE, fields: { ...VIENNA, date: { value: '2026-03-06', certain: false } } }
  await user.click(button('Replace the file'))
  await user.upload(container.querySelector('main input[type=file]') as HTMLInputElement, photo)
  await act(async () => uploads[1]?.answer(201, { id: SHARPER, sameFileAs: null }))
  await waitFor(() => expect(field('Date')).toHaveValue('2026-03-06'))
  expect(button('Confirm the date')).toBeInTheDocument()
})

test.each([
  [{ state: 'waiting', reason: 'provider-down', fields: null }, 'The provider does not answer'],
  [{ state: 'failed', reason: 'provider-down', fields: null }, 'The receipt could not be read'],
  [{ state: 'failed', reason: 'unreadable-answer', fields: null }, 'This receipt cannot be read'],
  [{ state: 'failed', reason: 'not-a-receipt', fields: null }, 'This does not look like a receipt'],
  [{ state: 'failed', reason: 'person-budget', fields: null }, 'You have used up your readings for today'],
  [{ state: 'failed', reason: 'company-budget', fields: null }, /^Your company has used up its readings/],
  [{ state: 'failed', reason: 'something-new', fields: null }, 'This receipt cannot be read'],
  [null, 'This receipt was not read'],
] satisfies [ReadingAnswer, string | RegExp][])(
  'while a receipt is not read, the form says why (%o)',
  async (reading, title) => {
    serve({ status: ON, reading, start: { ...DRAFT, merchant: 'Kiosk' } })
    const { container } = await openStored()
    const notice = (await screen.findByText(title)).closest<HTMLElement>('[role=status], [role=alert]')
    expect(notice).toHaveTextContent(/saved|Replace/)
    expect(field('Merchant')).toBeEnabled()
    expect(screen.queryAllByText(/^What you type yourself is marked/)).toHaveLength(
      reading?.state === 'waiting' ? 0 : 1,
    )
    expect(await axeViolations(container)).toEqual([])
  },
)

test('a currency that does not exist is shown as it was read, and the amount is left to the person', async () => {
  const fields: ReadingFields = {
    ...VIENNA,
    currency: { value: 'QQQ', certain: false },
    taxes: sure([{ label: 'USt', rate: 1000, amount: 565 }]),
    tip: sure(300),
  }
  serve({ status: ON, reading: { ...DONE, fields }, start: DRAFT })
  const { user } = await openStored()
  await user.click(await screen.findByRole('button', { name: 'Fill in the empty fields' }))
  expect(field('Country')).toHaveValue('AT')
  expect(field('Amount')).toHaveValue('')
  expect(screen.getByText('QQQ 62.10')).toBeInTheDocument()
  expect(screen.getByText('USt QQQ 5.65')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Use it' })).not.toBeInTheDocument()
})

test('whoever can add the missing key is led to it, and the others learn who can', async () => {
  serve({
    status: { on: false, provider: 'anthropic', state: 'off', keyOf: 'company' },
    ...{ reading: null, roles: ['employee', 'admin'], start: DRAFT },
  })
  const { unmount } = await openStored()
  expect(await screen.findByRole('link', { name: 'Add the AI key' })).toHaveAttribute('href', '/settings/reading')
  unmount()

  serve({ status: { on: false, provider: 'anthropic' }, reading: null, start: DRAFT })
  await openStored()
  const notice = (await screen.findByText('Receipts are not read at the moment')).closest<HTMLElement>('[role=status]')
  expect(notice).toHaveTextContent(/An administrator of your company/)
  expect(within(notice as HTMLElement).queryByRole('link')).not.toBeInTheDocument()
})

/** What the server has of an expense whose receipt was read like this, once it is saved. */
async function savedAfter(fields: ReadingFields, policy: World['policy'] = () => json(POLICY)) {
  const world: World = { status: ON, reading: RUNNING, policy }
  const { stored } = serve(world)
  const { arrive, user, container } = await addReceipt()
  await arrive()
  world.reading = { ...DONE, fields }
  await wait(2100)
  await waitFor(() => expect(field('Amount')).toHaveValue('62.10'))
  await wait(900)
  await waitFor(() => expect(stored()).toMatchObject({ amount: 6210 }))
  return { stored, user, container }
}
const unsure = <T,>(value: T) => ({ value, certain: false })
/** The bill of a hotel in Vienna for two nights. */
const stayIn = (facts: NonNullable<ReadingFields['facts']>): ReadingFields => ({
  ...{ ...VIENNA, kind: sure('hotel' as const), categoryId: HOTEL },
  facts,
})
const TWO_NIGHTS = { city: sure({ name: 'Vienna', id: 2761369 }), nights: sure(2) }
const NOTHING_SAID = { ...{ meal: null, nights: null, city: null, cityId: null, travelsBy: null, fromCity: null } }

test('the bill of a hotel fills in the city and the number of nights', async () => {
  const { stored } = await savedAfter(stayIn(TWO_NIGHTS))
  expect(field('Category')).toHaveDisplayValue('Hotels')
  expect([field('City').value, field('Nights').value]).toEqual(['Vienna', '2'])
  expect(stored()).toMatchObject({ ...NOTHING_SAID, city: 'Vienna', cityId: 2761369, nights: 2 })
})

test('a fact that is changed or emptied afterwards stands beside what was read, and is saved so', async () => {
  const { stored, user, container } = await savedAfter(stayIn(TWO_NIGHTS))
  const part = (name: string) => container.querySelector(`[data-field="${name}"]`)
  await user.clear(field('City'))
  await user.type(field('City'), 'Linz')
  expect(part('city')).toHaveTextContent('Changed by hand. On the receipt: Vienna')
  await user.clear(field('Nights'))
  expect(part('nights')).toHaveTextContent('On the receipt: 2')
  await wait(900)
  await waitFor(() => expect(stored()).toMatchObject({ city: 'Linz', cityId: null, nights: null }))
  await user.click(within(part('nights') as HTMLElement).getByRole('button', { name: 'Use it' }))
  expect(field('Nights')).toHaveValue('2')
})

test('a receipt with a time proposes the meal', async () => {
  const { stored } = await savedAfter({ ...VIENNA, facts: { meal: sure('dinner' as const) } })
  expect(screen.getByRole('radio', { name: 'Dinner' })).toBeChecked()
  expect(stored()).toMatchObject({ ...NOTHING_SAID, meal: 'dinner' })
})

test('a flight ticket fills in from where, to where, the departure and the day of the booking', async () => {
  const facts = {
    travelsBy: sure('flight' as const),
    ...{ fromCity: sure({ name: 'Geneva', id: 2660646 }), toCity: sure({ name: 'New York', id: 5128581 }) },
    ...{ bookedOn: sure('2026-02-20'), departsOn: sure('2026-04-02') },
  }
  const { stored } = await savedAfter({ ...VIENNA, kind: sure('flight' as const), categoryId: TRAVEL, facts })
  expect(screen.getByRole('radio', { name: 'Flight' })).toBeChecked()
  const shown = ['From', 'To', 'Departure', 'Booked on'].map((label) => field(label).value)
  expect(shown).toEqual(['Geneva', 'New York', '2026-04-02', '2026-02-20'])
  expect(stored()).toMatchObject({
    ...{ travelsBy: 'flight', fromCity: 'Geneva', fromCityId: 2660646, toCity: 'New York', toCityId: 5128581 },
    ...{ bookedOn: '2026-02-20', departsOn: '2026-04-02' },
  })
})

test('a company without a policy hears nothing of these, and neither does a reading from before', async () => {
  const facts = { meal: sure('dinner' as const) }
  expect((await savedAfter({ ...VIENNA, facts }, () => json({ isSet: false }))).stored()).toMatchObject(NOTHING_SAID)
})

test('a receipt that was read before there were policies fills in what it always did', async () => {
  expect((await savedAfter(VIENNA)).stored()).toMatchObject({ ...NOTHING_SAID, categoryId: MEAL })
})

test('a fact that was hard to read is confirmed before the expense can be sent', async () => {
  const facts = { city: unsure({ name: 'Vienna', id: 2761369 }), nights: unsure(2) }
  const { stored, user, container } = await savedAfter(stayIn(facts))
  await user.click(button('Confirm the date'))
  expect(button('Send')).toBeDisabled()
  expect([field('City').value, field('Nights').value]).toEqual(['Vienna', '2'])
  expect(await axeViolations(container)).toEqual([])
  await user.click(button('Confirm the city'))
  expect(button('Send')).toBeDisabled()
  await user.click(button('Confirm the number of nights'))
  expect(button('Send')).toBeEnabled()
  await wait(900)
  await waitFor(() => expect(stored()).toMatchObject({ confirmedFields: ['date', 'city', 'nights'] }))
})

test('the form waits for a policy that answers late, and the reading then fills in its facts', async () => {
  const late = held(() => json(POLICY))
  const world: World = { status: ON, reading: RUNNING, policy: late.answer }
  const { stored, calls } = serve(world)
  const app = renderApp('/expenses/new')
  await waitFor(() => expect(calls.map(({ key }) => key)).toContain('GET /api/policy'))
  await wait(1000)
  expect(screen.queryByRole('heading', { name: 'Drop a receipt here' })).not.toBeInTheDocument()
  late.release()
  const { arrive } = await addReceiptTo(app)
  await arrive()
  world.reading = { ...DONE, fields: stayIn(TWO_NIGHTS) }
  await wait(2100)
  await waitFor(() => expect(field('Amount')).toHaveValue('62.10'))
  await wait(900)
  await waitFor(() => expect(stored()).toMatchObject({ amount: 6210, city: 'Vienna', cityId: 2761369, nights: 2 }))
})

test('a policy that could not be asked for takes no fact out of the expense', async () => {
  const { stored } = await savedAfter(stayIn(TWO_NIGHTS), () => json({ code: 'INTERNAL' }, 500))
  expect(stored()).toMatchObject({ city: 'Vienna', cityId: 2761369, nights: 2 })
})

test('a doubtful fact is no question any more under a category that does not use it', async () => {
  const facts = { city: unsure({ name: 'Vienna', id: 2761369 }), nights: sure(2) }
  const { user } = await savedAfter(stayIn(facts))
  await user.click(button('Confirm the date'))
  expect(button('Confirm the city')).toBeInTheDocument()
  await user.selectOptions(field('Category'), 'Train and flight')
  expect(screen.queryByRole('button', { name: 'Confirm the city' })).not.toBeInTheDocument()
  expect(button('Send')).toBeEnabled()
  await user.selectOptions(field('Category'), 'Hotels')
  expect(button('Confirm the city')).toBeInTheDocument()
  expect(button('Send')).toBeDisabled()
})
