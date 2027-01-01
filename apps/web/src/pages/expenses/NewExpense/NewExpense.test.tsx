import type { ReceiptFields } from '@reimbear/reading'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { held, json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { mockUploads } from '../../../../test/upload-mock.ts'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import type { Changes, Expense } from './form.ts'
import type { ReportOfExpense, SubmitResult } from './reportRoutes.ts'

/** What was read on the receipt of the test, if anything was. */
const reading = { fields: null as ReceiptFields | null }

beforeEach(() => {
  reading.fields = null
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-03-10T10:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// As a browser does, and the test environment does not: what is set aside takes no focus.
const focus = HTMLElement.prototype.focus
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    if (!this.closest('[inert]')) focus.call(this, options)
  })
})

const uuid = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f${end}`
const [MEAL, OFFICE, OLD, NORDWIND, VIENNA, RECEIPT, SINGLE] = [
  '0c01',
  '0c02',
  '0c03',
  '0d01',
  '0e01',
  '0f01',
  '0e02',
].map(uuid) as [string, string, string, string, string, string, string]
const STORED = uuid('0a09')
const ada = { id: uuid('0c03'), name: 'Ada', email: 'ada@acme.test', locale: 'en' }

const EMPTY: Expense = {
  id: STORED,
  version: 1,
  kind: 'purchase',
  reportId: null,
  spentOn: null,
  datePrinted: null,
  merchant: null,
  merchantLatin: null,
  note: null,
  categoryId: null,
  projectId: null,
  country: 'CH',
  currency: 'CHF',
  currencyDigits: 2,
  amount: null,
  tip: null,
  companyAmount: null,
  rate: null,
  rateSource: null,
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
}
const LUNCH: Expense = {
  ...EMPTY,
  version: 4,
  merchant: 'Gasthaus Zum Blauen Krug',
  spentOn: '2026-03-05',
  amount: 6210,
  companyAmount: 6210,
  rateSource: 'same',
  categoryId: OFFICE,
  lines: [{ vatRate: 810, gross: 6210, vat: 465 }],
}
const REPORT: ReportOfExpense = {
  id: SINGLE,
  title: 'Gasthaus Zum Blauen Krug',
  single: true,
  state: 'submitted',
  waitingFor: ['Mia Keller'],
  steps: [{ reason: null, by: { name: 'Ada' } }],
}

/** What one unit is worth in francs. Nobody publishes a rate for the won of North Korea. */
const RATES: Record<string, { rate: number; rateSource: 'ecb' | 'ec-monthly' }> = {
  EUR: { rate: 0.94, rateSource: 'ecb' },
  USD: { rate: 0.8, rateSource: 'ecb' },
  JPY: { rate: 0.0051, rateSource: 'ecb' },
}

/** Answers as the server does, with one expense at most. The answers of a test come before. */
function serve(
  start: Expense | null = null,
  answers: Parameters<typeof mockApi>[0] = {},
  { findings = () => [] }: { findings?: (expense: Expense) => Expense['findings'] } = {},
) {
  let stored = start
  let losesAnswer = false
  const lost = () => {
    losesAnswer = false
    return Promise.reject(new TypeError('The connection broke'))
  }
  const put = (changes: Changes & { reportId?: string | null }) => {
    const { chargedAmount, ...columns } = changes
    const before = stored ?? EMPTY
    const next = { ...before, ...columns } as Expense
    const isAbroad = next.country !== 'CH'
    const wasCharged = before.rateSource === 'card' ? before.companyAmount : null
    const isOther = next.amount !== before.amount || next.currency !== before.currency
    const goes = wasCharged !== null && chargedAmount === undefined && isOther
    const charged = chargedAmount === undefined ? (goes ? null : wasCharged) : chargedAmount
    const official = next.currency === null ? undefined : RATES[next.currency]
    if (isAbroad) next.lines = next.amount === null ? [] : [{ vatRate: 0, gross: next.amount, vat: 0 }]
    else next.taxes = []
    Object.assign(next, { companyAmount: next.amount, rate: '1', rateSource: 'same', rateDay: null })
    if (next.currency !== 'CHF') {
      Object.assign(next, { companyAmount: null, rate: null, rateSource: null })
      if (charged) Object.assign(next, { companyAmount: charged, rateSource: 'card' })
      else if (official && next.spentOn) {
        const digits = next.currency === 'JPY' ? 100 : 1
        Object.assign(next, { ...official, rate: String(official.rate), rateDay: next.spentOn })
        next.companyAmount = next.amount === null ? null : Math.round(next.amount * official.rate * digits)
      }
    }
    const needs = { spentOn: 1, merchant: 1, categoryId: 1, amount: 1 }
    next.missing = Object.keys(needs).filter((key) => next[key as keyof typeof needs] === null)
    if (next.amount !== null && next.spentOn !== null && next.companyAmount === null) next.missing.push('companyAmount')
    if (next.amount !== null && next.lines.length === 0) next.missing.push('lines')
    if (next.categoryId === MEAL && next.attendees.length === 0) next.missing.push('attendees')
    next.findings = findings(next)
    stored = next
    const dropped = {
      lines: isAbroad && before.country === 'CH' ? before.lines : [],
      taxes: isAbroad ? [] : before.taxes,
      chargedAmount: goes ? wasCharged : null,
      typedRate: null,
    }
    const hasDropped = dropped.lines.length + dropped.taxes.length > 0 || goes
    return { ...next, dropped: hasDropped ? dropped : null }
  }

  const api = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user: ada, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () =>
      json({ companies: [{ id: uuid('0a01'), name: 'Acme', roles: ['employee'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/accounting-settings': () => json({ country: 'CH', currency: 'CHF' }),
    'GET /api/categories': () =>
      json({
        categories: [
          { id: OLD, name: 'Fax', kind: null, needsAttendees: false, position: 0, archived: true },
          { id: OFFICE, name: 'Office supplies', kind: 'office', needsAttendees: false, position: 2, archived: false },
          { id: MEAL, name: 'Meals', kind: 'meal', needsAttendees: true, position: 1, archived: false },
        ],
      }),
    'GET /api/projects': () => json({ projects: [{ id: NORDWIND, name: 'Nordwind', code: null, archived: false }] }),
    'GET /api/rules': () =>
      json({ rules: [{ kind: 'receipt-required', amount: 2000, currency: 'CHF', level: 'warn' }] }),
    'GET /api/vat-rates': () => json({ country: { standard: 810, reduced: [380, 260] }, own: [], ownOnOtherDays: [] }),
    'GET /api/reports': () =>
      json({ reports: [{ id: VIENNA, title: 'Vienna customer visit', single: false }], next: null, owed: null }),
    // My expenses, where some of the tests end, reads it whole.
    [`GET /api/reports/${VIENNA}`]: () => json({ code: 'NOT_FOUND' }, 404),
    'GET /api/expenses': () => json({ expenses: [], next: null }),
    [`GET /api/receipts/${RECEIPT}`]: () =>
      json({
        id: RECEIPT,
        name: 'lunch.jpg',
        preview: { state: reading.fields ? 'ready' : 'pending', pages: [], pageCount: null },
        reading: reading.fields && { state: 'done', reason: null, fields: reading.fields },
      }),
    [`GET /api/receipts/${RECEIPT}/pages/1`]: () =>
      new Response('a page', { headers: { 'Content-Type': 'image/webp' } }),
    'GET /api/reading': () => json({ on: true, provider: 'anthropic' }),
    'GET /api/people/me': () => json({ manager: null, substitute: null, readingSeen: true }),
    'POST /api/expenses': (body) => {
      const { id, ...parts } = body as Changes & { id: string }
      if (stored) return json(stored)
      stored = { ...EMPTY, id, country: null, currency: null }
      const created = { ...put(parts), dropped: undefined }
      return losesAnswer ? lost() : json(created, 201)
    },
    'POST /api/expenses/submit': () => submitted({ reportId: SINGLE, code: null }),
    [`GET /api/reports/${SINGLE}`]: () => json(REPORT),
    ...answers,
  })
  // The id of a new expense is made by the page.
  const fetched = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (!/^\/api\/expenses\/[0-9a-f-]{36}$/.test(path)) return fetched(request)
    const key = `${request.method} /api/expenses/:id`
    const text = await request.clone().text()
    const body: unknown = text === '' ? undefined : JSON.parse(text)
    api.calls.push({ key, body, company: request.headers.get('x-company-id') })
    const answer = answers[key]
    if (answer) return answer(body, request)
    if (request.method === 'GET') return stored ? json(stored) : json({ code: 'NOT_FOUND' }, 404)
    const { version, ...changes } = body as Changes & { version: number }
    if (version !== stored?.version) return json({ code: 'CHANGED_MEANWHILE' }, 409)
    const { country, amount, lines } = { ...stored, ...changes }
    const sum = lines.reduce((all, { gross }) => all + gross, 0)
    if (country === 'CH' && lines.length > 0 && amount !== null && sum !== amount) {
      return json({ code: 'LINES_DO_NOT_ADD_UP' }, 422)
    }
    const changed = put(changes)
    stored = { ...(stored as Expense), version: version + 1 }
    return losesAnswer ? lost() : json({ ...changed, version: version + 1 })
  })
  return {
    ...api,
    stored: () => stored,
    /** Another tab changes the expense. */
    elsewhere: (parts: Partial<Expense>) => {
      if (stored) stored = { ...stored, ...parts, version: stored.version + 1 }
    },
    put,
    /** The next change is taken, and its answer never comes. */
    loseAnswer: () => {
      losesAnswer = true
    },
    saves: () => api.calls.filter(({ key }) => /^(POST|PATCH) \/api\/expenses(\/:id)?$/.test(key)),
  }
}

const submitted = (result: Omit<SubmitResult, 'id'>) => json({ results: [{ id: STORED, ...result }] })
const person = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
const pause = () => act(() => vi.advanceTimersByTimeAsync(900))
/** Whether the browser asks before it closes the page. */
const asksToClose = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
const menu = (name: string) => screen.getByRole('link', { name })
const button = (name: string) => screen.getByRole('button', { name })
const field = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label)
const photo = new File(['a photo'], 'lunch.jpg', { type: 'image/jpeg' })

/** Opens a new expense, without a receipt. */
async function byHand(address = '/expenses/new') {
  const app = renderApp(address)
  const user = person()
  await user.click(await screen.findByRole('button', { name: 'Enter it without a receipt' }))
  return { ...app, user }
}

async function withReceipt(file = photo) {
  const uploads = mockUploads()
  const app = renderApp('/expenses/new')
  const user = person()
  await screen.findByRole('heading', { name: 'Drop a receipt here' })
  const input = app.container.querySelector<HTMLInputElement>('input[type=file]')
  if (!input) throw new Error('There is no input for a file')
  await user.upload(input, file)
  await waitFor(() => expect(uploads).toHaveLength(1))
  const [upload] = uploads
  if (!upload) throw new Error('Nothing was sent')
  return { ...app, user, uploads, upload }
}

async function openStored() {
  const app = renderApp(`/expenses/${STORED}`)
  await screen.findByLabelText('Merchant')
  return { ...app, user: person() }
}

test('the page starts with the receipt, and says when none is needed', async () => {
  serve()
  renderApp('/expenses/new')
  expect(await screen.findByRole('heading', { name: 'Drop a receipt here' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'New expense' })).toBeInTheDocument()
  expect(document.title).toBe('New expense – Reimbear')
  expect(await screen.findByText(/^Up to CHF\s20.00 Acme asks for none/)).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a day that has begun where the person is can be entered, before it has where the company is', async () => {
  // It is 00:30 on 1 January in Auckland, and 03:30 on 31 December in Los Angeles.
  vi.setSystemTime(new Date('2026-12-31T11:30:00Z'))
  const asked: (string | null)[] = []
  const { saves } = serve(null, {
    'GET /api/accounting-settings': () =>
      json({ country: 'US', currency: 'USD', timeZone: 'America/Los_Angeles', taxMode: 'printed' }),
    'GET /api/vat-rates': (_body, { url }) => {
      asked.push(new URL(url).searchParams.get('day'))
      return json({ country: null, own: [], ownOnOtherDays: [] })
    },
  })
  const { user } = await byHand()
  // Without a date, the rates are those of the day of the company.
  expect(new Set(asked)).toEqual(new Set(['2026-12-31']))
  expect(field('Date')).toHaveAttribute('max', '2027-01-01')
  await user.type(field('Date'), '2027-01-01')
  await user.tab()
  expect(field('Date')).not.toHaveAccessibleDescription(/in the future/)
  await pause()
  await waitFor(() => expect(saves().at(-1)?.body).toMatchObject({ spentOn: '2027-01-01' }))
  await user.clear(field('Date'))
  await user.type(field('Date'), '2027-01-02')
  await user.tab()
  expect(field('Date')).toHaveAccessibleDescription(/in the future/)
  await pause()
  expect(saves().map(({ body }) => (body as Changes).spentOn)).not.toContain('2027-01-02')
})

test('an expense is typed by hand, saved on a pause, and sent on its own', async () => {
  const { saves, calls } = serve()
  const { user, location, container } = await byHand()
  await pause()
  // Nothing was typed yet, so nothing exists.
  expect(saves()).toEqual([])
  expect(location()).toBe('/expenses/new')

  await user.type(field('Merchant'), 'Gasthaus Zum Blauen Krug')
  expect(screen.queryByText('Saved. It is not sent yet.')).not.toBeInTheDocument()
  await pause()
  expect(await screen.findByText('Saved. It is not sent yet.')).toBeInTheDocument()
  expect(saves()).toHaveLength(1)
  const { id } = (saves()[0]?.body ?? {}) as { id: string }
  expect(location()).toBe(`/expenses/${id}`)
  // The page goes on where it was.
  expect(field('Merchant')).toHaveFocus()

  await user.type(field('Date'), '2026-03-05')
  await user.type(field('Amount'), '62.10')
  expect(field('Rate 1')).toHaveDisplayValue('8.1%')
  expect(field('VAT 1')).toHaveValue('4.65')
  await user.selectOptions(field('Category'), 'Meals')
  // Whoever types was there, and can say who else was.
  await user.type(field('Add a person'), 'Clara Vogt, Nordwind{Enter}')
  expect(within(screen.getByRole('group', { name: 'Who was at the table' })).getAllByRole('listitem')).toHaveLength(2)
  await user.selectOptions(field(/^Project/), 'Nordwind')
  expect(await axeViolations(container)).toEqual([])

  await user.click(button('Send'))
  const heading = await screen.findByRole('heading', { name: 'Expense sent' })
  expect(heading).toHaveFocus()
  expect(await screen.findByText(/^Mia Keller will look at it/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See this expense' })).toHaveAttribute('href', `/reports/${SINGLE}`)
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  expect(calls.filter(({ key }) => key === 'POST /api/expenses/submit').map(({ body }) => body)).toEqual([
    { expenses: [{ id, version: expect.any(Number) }], explanations: [] },
  ])
  expect(saves().map(({ body }) => body)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ attendees: ['Ada', 'Clara Vogt, Nordwind'], projectId: NORDWIND }),
    ]),
  )
  const count = saves().length
  await pause()
  expect(saves()).toHaveLength(count)
  expect(await axeViolations(container)).toEqual([])
})

test('"New expense" in the menu starts another one', async () => {
  serve()
  const { user, location } = await byHand()
  await user.type(field('Merchant'), 'Kiosk')
  await pause()
  await waitFor(() => expect(location()).not.toBe('/expenses/new'))
  await user.click(screen.getByRole('link', { name: 'New expense' }))
  expect(await screen.findByRole('heading', { name: 'Drop a receipt here' })).toBeInTheDocument()
})

test('what was typed just before the page is left is saved too', async () => {
  const { saves } = serve()
  const { user } = await byHand()
  await user.type(field('Merchant'), 'Kiosk')
  await user.click(screen.getByRole('link', { name: 'Account' }))
  await waitFor(() => expect(saves()).toHaveLength(1))
  expect(saves()[0]?.body).toMatchObject({ merchant: 'Kiosk' })
})

test('the receipt is there at once, and the expense is saved as soon as it has arrived', async () => {
  const { saves } = serve()
  const { upload, user } = await withReceipt()
  // From the file of this device: nothing has been answered yet.
  const image = screen.getByRole('img', { name: 'Receipt lunch.jpg' })
  expect(image).toHaveAttribute('src', expect.stringMatching(/^blob:/))
  expect(upload.body).toBe(photo)
  expect(screen.queryByText(/^The receipt is saved/)).not.toBeInTheDocument()
  await act(async () => upload.progress(45, 100))
  expect(screen.getByText('45%')).toBeInTheDocument()
  // The fields work in the meantime, and the expense waits for its receipt.
  await user.type(field('Merchant'), 'Kiosk')
  expect(button('Send')).toBeDisabled()
  expect(button('Send')).toHaveAccessibleDescription('You can send the expense once its receipt is saved.')

  await act(async () => upload.answer(201, { id: RECEIPT, sameFileAs: null }))
  await waitFor(() => expect(saves().at(-1)?.body).toMatchObject({ receiptId: RECEIPT, merchant: 'Kiosk' }))
  expect(button('Send')).toBeEnabled()
  expect(screen.getByText(/^The receipt is saved/)).toBeInTheDocument()
  // The pages of the server are not ready, so the photo of this device stays.
  expect(image).toBeInTheDocument()
})

test.each(['pending', 'failed'] as const)('the form works while the preview of the receipt is %s', async (state) => {
  const { stored } = serve(
    { ...LUNCH, receiptId: RECEIPT },
    {
      [`GET /api/receipts/${RECEIPT}`]: () =>
        json({ id: RECEIPT, name: 'lunch.pdf', preview: { state, pages: [], pageCount: null }, reading: null }),
    },
  )
  const { user } = await openStored()
  const text = state === 'failed' ? /could not show this receipt/ : /is being prepared/
  expect(await screen.findByText(text)).toBeInTheDocument()
  await user.type(field('Merchant'), ' Wien')
  await pause()
  await waitFor(() => expect(stored()?.merchant).toBe('Gasthaus Zum Blauen Krug Wien'))
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
})

test('a pending preview is asked for again until it is there', async () => {
  let asked = 0
  serve(
    { ...LUNCH, receiptId: RECEIPT },
    {
      [`GET /api/receipts/${RECEIPT}`]: () => {
        asked += 1
        const state = asked < 3 ? 'pending' : 'failed'
        return json({ id: RECEIPT, name: 'a.pdf', preview: { state, pages: [], pageCount: null }, reading: null })
      },
    },
  )
  await openStored()
  await waitFor(() => expect(asked).toBe(1))
  for (let turn = 0; turn < 5; turn += 1) await act(() => vi.advanceTimersByTimeAsync(2100))
  expect(asked).toBe(3)
})

test('a receipt that does not arrive is said, and sent again as the same one', async () => {
  const { saves } = serve()
  const { user, uploads, upload } = await withReceipt()
  await act(async () => upload.answer(507, { code: 'COMPANY_STORAGE_FULL' }))
  expect(await screen.findByText(/Your company has used all its room/)).toBeInTheDocument()
  expect(button('Send')).toBeDisabled()
  await user.click(button('Try again'))
  expect(uploads).toHaveLength(2)
  expect(uploads[1]?.url.searchParams.get('id')).toBe(upload.url.searchParams.get('id'))
  await act(async () => uploads[1]?.fail())
  await user.click(await screen.findByRole('button', { name: 'Go on without it' }))
  expect(button('Send')).toBeEnabled()
  expect(saves()).toEqual([])
})

test('another file takes the place of a receipt once it has arrived', async () => {
  const other = uuid('0f02')
  const { stored } = serve(
    { ...LUNCH, receiptId: RECEIPT },
    {
      [`GET /api/receipts/${other}`]: () =>
        json({ id: other, name: 'sharp.jpg', preview: { state: 'failed', pages: [], pageCount: null }, reading: null }),
    },
  )
  const uploads = mockUploads()
  const { user, container } = await openStored()
  await user.click(button('Replace the file'))
  await user.upload(
    container.querySelector<HTMLInputElement>('main input[type=file]') as HTMLInputElement,
    new File(['sharper'], 'sharp.jpg', { type: 'image/jpeg' }),
  )
  expect(stored()?.receiptId).toBe(RECEIPT)
  await act(async () => uploads[0]?.answer(201, { id: other, sameFileAs: RECEIPT }))
  await waitFor(() => expect(stored()?.receiptId).toBe(other))
  expect(screen.getByText(/^You already added this file once/)).toBeInTheDocument()
})

test('a photo of 48 megapixels is shown and sent as it is', async () => {
  serve()
  const large = new File([new Uint8Array(17 * 1024 * 1024)], 'large.jpg', { type: 'image/jpeg' })
  const { upload } = await withReceipt(large)
  expect(upload.body).toBe(large)
  const image = screen.getByRole('img', { name: 'Receipt large.jpg' })
  Object.defineProperties(image, { naturalWidth: { value: 8064 }, naturalHeight: { value: 5952 } })
  await act(async () => image.dispatchEvent(new Event('load')))
  // Its place has taken its shape.
  expect(image.parentElement).toHaveAttribute('data-measured')
})

test('a receipt from New York keeps its taxes under their printed names, its tip and the rate of the day', async () => {
  const { saves, stored } = serve()
  const { user } = await byHand()
  await user.type(field('Merchant'), 'Lantern Street Diner')
  await user.type(field('Date'), '2026-02-06')
  await user.selectOptions(field('Country'), 'US')
  expect(field('Currency')).toHaveValue('USD')
  await user.type(field('Amount'), '67.71')
  const taxes = within(screen.getByRole('group', { name: 'Taxes' }))
  expect(taxes.getByText(/They are not claimed back in Switzerland/)).toBeInTheDocument()
  for (const [index, [name, rate, amount]] of [
    ['State tax', '4', '2.12'],
    ['City tax', '4.5', '2.39'],
    ['MCTD surcharge', '0.375', '0.20'],
  ].entries()) {
    if (index > 0) await user.click(taxes.getByRole('button', { name: 'Add a tax' }))
    await user.type(field(`Name of tax ${index + 1}`), name as string)
    await user.type(field(`Rate ${index + 1}, in %`), rate as string)
    await user.type(field(`Amount of tax ${index + 1}`), amount as string)
  }
  expect(taxes.getByText(/Only two decimals of a rate are kept, so 0.375 is left out/)).toBeInTheDocument()
  await user.click(taxes.getByRole('button', { name: 'Add a tip' }))
  await user.type(field(/^Tip/), '10')
  await pause()
  await waitFor(() =>
    expect(stored()).toMatchObject({
      country: 'US',
      currency: 'USD',
      amount: 6771,
      tip: 1000,
      taxes: [
        { label: 'State tax', rate: 400, amount: 212 },
        { label: 'City tax', rate: 450, amount: 239 },
        { label: 'MCTD surcharge', rate: null, amount: 20 },
      ],
    }),
  )
  // The line of the cost is the work of the server.
  for (const { body } of saves()) expect((body as Changes).lines ?? []).toEqual([])
  expect(await screen.findByRole('status', { name: 'Amount in CHF' })).toHaveTextContent('CHF 54.17')
  expect(screen.getByText('USD 1 = CHF 0.8, European Central Bank, 6 February 2026')).toBeInTheDocument()
})

test('a receipt from Osaka has a second name in Latin letters, and what the card was charged wins', async () => {
  const { stored } = serve()
  const { user } = await byHand()
  await user.type(field('Merchant'), 'Aoi')
  expect(screen.queryByLabelText(/^Name in Latin letters/)).not.toBeInTheDocument()
  await user.clear(field('Merchant'))
  await user.type(field('Merchant'), '居酒屋 あおい灯り')
  await user.type(field(/^Name in Latin letters/), 'Aoi Akari')
  await user.type(field('Date'), '2026-02-26')
  await user.selectOptions(field('Country'), 'JP')
  await user.type(field('Amount'), '11000')
  const converted = screen.getByRole('status', { name: 'Amount in CHF' })
  // No amount is shown before the server gave it.
  expect(converted).toHaveTextContent('CHF …')
  await pause()
  await waitFor(() => expect(converted).toHaveTextContent('CHF 56.10'))
  expect(screen.getByText(/^JPY 100 = CHF 0.51, European Central Bank/)).toBeInTheDocument()

  await user.click(button('Use what my card was charged'))
  await user.type(field(/^What my card was charged/), '57.35')
  await pause()
  await waitFor(() => expect(stored()).toMatchObject({ rateSource: 'card', companyAmount: 5735 }))
  expect(converted).toHaveTextContent('CHF 57.35')
  expect(stored()).toMatchObject({ merchant: '居酒屋 あおい灯り', merchantLatin: 'Aoi Akari', amount: 11000 })

  // That was about 11,000 yen.
  await user.clear(field('Amount'))
  await user.type(field('Amount'), '12000')
  await pause()
  expect(await screen.findByText(/^What your card was charged, CHF\s57.35, was taken out/)).toBeInTheDocument()
  await waitFor(() => expect(converted).toHaveTextContent('CHF 61.20'))
  await pause()
  expect(stored()).toMatchObject({ rateSource: 'ecb', companyAmount: 6120 })
})

test('without an official rate the page asks what the card was charged', async () => {
  serve({ ...LUNCH, country: 'KP', currency: 'KPW', companyAmount: null, rateSource: null, missing: ['companyAmount'] })
  const { user } = await openStored()
  expect(
    await screen.findByText(/^Neither the European Central Bank nor the European Commission has a rate for KPW/),
  ).toBeInTheDocument()
  await user.click(button('Send'))
  const charged = field(/^What my card was charged/)
  await waitFor(() => expect(charged).toHaveFocus())
  expect(charged).toHaveAccessibleDescription(/Type the amount in CHF. It is what you get back/)
})

test('changing the country says what it drops', async () => {
  const { stored } = serve(LUNCH)
  const { user, container } = await openStored()
  await user.selectOptions(field('Country'), 'AT')
  expect(field('Currency')).toHaveValue('EUR')
  await pause()
  expect(
    await screen.findByText(/^You changed the country, so the VAT was taken out: 8.1% \(CHF\s4.65\)/),
  ).toBeVisible()
  expect(screen.getByRole('group', { name: 'Taxes' })).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
  await user.type(field('Name of tax 1'), 'USt')
  await user.type(field('Amount of tax 1'), '10.35')
  await pause()
  await waitFor(() => expect(stored()?.taxes).toEqual([{ label: 'USt', rate: null, amount: 1035 }]))
  await user.selectOptions(field('Country'), 'CH')
  await pause()
  expect(await screen.findByText(/these taxes were taken out: USt \(EUR\s10.35\)/)).toBeInTheDocument()
  await waitFor(() => expect(stored()).toMatchObject({ currency: 'CHF', taxes: [], lines: LUNCH.lines }))
})

test('a second VAT rate leaves the rest to the last one', async () => {
  const { stored } = serve(LUNCH)
  const { user } = await openStored()
  await user.click(button('Add a rate'))
  // The amount was the whole of it. Now it is to be split.
  expect(field('Amount 1, with VAT')).toHaveValue('')
  await user.type(field('Amount 1, with VAT'), '20')
  await user.selectOptions(field('Rate 2'), '2.6%')
  expect(screen.getByText('The rest, with VAT').parentElement).toHaveTextContent('CHF 42.10')
  await pause()
  await waitFor(() =>
    // 20.00 × 8.1 / 108.1 = 1.4986, and 42.10 × 2.6 / 102.6 = 1.0669.
    expect(stored()?.lines).toEqual([
      { vatRate: 810, gross: 2000, vat: 150 },
      { vatRate: 260, gross: 4210, vat: 107 },
    ]),
  )
  await user.clear(field('Amount 1, with VAT'))
  await user.type(field('Amount 1, with VAT'), '80')
  expect(screen.getByText(/^The amounts of the rates are higher than the total/)).toBeInTheDocument()
})

test('a rate that is not in the list can be typed', async () => {
  const { stored } = serve(LUNCH)
  const { user } = await openStored()
  await user.selectOptions(field('Rate 1'), 'Another rate')
  await user.type(field('Rate 1, in percent'), '7.7')
  await pause()
  // 62.10 × 7.7 / 107.7 = 4.4398.
  await waitFor(() => expect(stored()?.lines).toEqual([{ vatRate: 770, gross: 6210, vat: 444 }]))
})

test('what is missing is said beside each field, and the first one gets the focus', async () => {
  const { saves, calls } = serve()
  const { user } = await byHand()
  await user.click(button('Send'))
  await waitFor(() => expect(field('Merchant')).toHaveFocus())
  expect(field('Merchant')).toHaveAccessibleDescription(/The merchant is missing/)
  for (const label of ['Date', 'Amount', 'Category']) expect(field(label)).toBeInvalid()
  // An empty expense is not worth keeping.
  expect(saves()).toEqual([])

  await user.type(field('Merchant'), 'Kiosk')
  expect(field('Merchant')).toBeValid()
  await user.click(button('Send'))
  await waitFor(() => expect(field('Date')).toHaveFocus())
  expect(calls.map(({ key }) => key)).not.toContain('POST /api/expenses/submit')
})

test('what the server finds missing when it is sent gets the focus too', async () => {
  serve(LUNCH, {
    'POST /api/expenses/submit': () =>
      submitted({ reportId: null, code: 'EXPENSES_INCOMPLETE', missing: ['categoryId', 'spentOn'] }),
  })
  const { user } = await openStored()
  await user.click(button('Send'))
  await waitFor(() => expect(field('Date')).toHaveFocus())
  expect(screen.queryByRole('heading', { name: 'Expense sent' })).not.toBeInTheDocument()
})

test('a rule that stops the expense at the last moment is shown', async () => {
  const found = { expenseId: STORED, kind: 'duplicate', level: 'block', otherExpenseId: null } as const
  serve(LUNCH, {
    'POST /api/expenses/submit': () =>
      submitted({
        reportId: null,
        code: 'RULE_BLOCKS',
        findings: [{ ...found, rule: { kind: 'duplicate' }, explanation: null }],
      }),
  })
  const { user } = await openStored()
  await user.click(button('Send'))
  expect(await screen.findByText(/^A rule of your company does not allow this expense/)).toBeInTheDocument()
  expect(within(screen.getByRole('list', { name: 'What was found' })).getByRole('listitem')).toHaveTextContent(
    'To correct',
  )
  expect(button('Send')).toBeDisabled()
  expect(button('Save for later')).toBeEnabled()
})

test('an answer that is lost while sending is asked for again, and the expense is sent once', async () => {
  let turn = 0
  const { calls } = serve(LUNCH, {
    'POST /api/expenses/submit': () => {
      turn += 1
      return turn === 1
        ? Promise.reject(new TypeError('The connection broke'))
        : submitted({ reportId: SINGLE, code: null })
    },
  })
  const { user } = await openStored()
  await user.click(button('Send'))
  expect(await screen.findByText(/^Something went wrong/)).toBeInTheDocument()
  // It may have left: only the server knows.
  expect(screen.queryByText('The expense was not sent')).not.toBeInTheDocument()
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  const sent = calls.filter(({ key }) => key === 'POST /api/expenses/submit')
  expect(sent[1]?.body).toEqual(sent[0]?.body)
})

test('a lost receipt is explained before the expense is sent, and the reason goes with it', async () => {
  const finding = { kind: 'receipt-required', level: 'warn', otherExpenseId: null, explanation: null } as const
  const { calls } = serve({ ...LUNCH, findings: [finding] }, {}, { findings: () => [finding] })
  const { user, container } = await openStored()
  await user.click(button('Send'))
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'The receipt is lost' })).toHaveFocus())
  await user.click(screen.getByRole('checkbox', { name: 'The receipt is lost' }))
  expect(field('What happened?')).toBeInvalid()
  const enough = 'That is enough: the expense can be sent without its receipt.'
  expect(screen.queryByText(enough)).not.toBeInTheDocument()
  await user.type(field('What happened?'), 'The wind took it.')
  expect(screen.getByText(enough)).toHaveAttribute('role', 'status')
  expect(await axeViolations(container)).toEqual([])
  // It stands where the receipt would be, before the fields.
  const add = button('Add the receipt')
  expect(add.compareDocumentPosition(field('What happened?'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(field('What happened?').compareDocumentPosition(field('Merchant'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  expect(calls.find(({ key }) => key === 'POST /api/expenses/submit')?.body).toMatchObject({
    explanations: [{ kind: 'receipt-required', text: 'The wind took it.' }],
  })
})

test('an answer that is lost on the way makes one expense', async () => {
  let isLost = true
  const server = serve(null, {
    'POST /api/expenses': (body) => {
      const { id, ...parts } = body as Changes & { id: string }
      if (!isLost) return json(server.stored())
      isLost = false
      server.put({ ...parts })
      server.elsewhere({ id, version: 0 })
      return Promise.reject(new TypeError('The connection broke'))
    },
  })
  const { user } = await byHand()
  await user.type(field('Merchant'), 'Kiosk')
  await pause()
  expect(await screen.findByText('Your last changes are not saved')).toBeInTheDocument()
  await user.type(field('Merchant'), ' Bern')
  await pause()
  expect(await screen.findByText('Saved. It is not sent yet.')).toBeInTheDocument()
  const created = server.saves().filter(({ key }) => key === 'POST /api/expenses')
  expect(created).toHaveLength(2)
  expect(new Set(created.map(({ body }) => (body as { id: string }).id)).size).toBe(1)
  await waitFor(() => expect(server.stored()?.merchant).toBe('Kiosk Bern'))
})

test('a change whose answer is lost is no conflict', async () => {
  let isLost = true
  const server = serve(LUNCH, {
    'PATCH /api/expenses/:id': (body) => {
      const { version, ...changes } = body as Changes & { version: number }
      if (version !== server.stored()?.version) return json({ code: 'CHANGED_MEANWHILE' }, 409)
      server.put(changes)
      server.elsewhere({})
      if (!isLost) return json({ ...server.stored(), dropped: null })
      isLost = false
      return Promise.reject(new TypeError('The connection broke'))
    },
  })
  const { user } = await openStored()
  await user.type(field('Merchant'), ' 1')
  await pause()
  await user.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Saved. It is not sent yet.')).toBeInTheDocument()
  await user.type(field('Merchant'), '2')
  await pause()
  await waitFor(() => expect(server.stored()?.merchant).toBe('Gasthaus Zum Blauen Krug 12'))
  expect(screen.queryByText(/changed since you opened it/)).not.toBeInTheDocument()
})

test('the second of two tabs is told, and writes over nothing', async () => {
  const server = serve(LUNCH)
  const { user } = await openStored()
  server.elsewhere({ merchant: 'Changed in the other tab' })
  await user.type(field('Merchant'), ' 1')
  await pause()
  expect(await screen.findByText(/^This was changed since you opened it/)).toBeInTheDocument()
  await user.type(field('Merchant'), ' 2')
  await pause()
  expect(server.stored()?.merchant).toBe('Changed in the other tab')
  await user.click(button('Load the expense again'))
  await waitFor(() => expect(field('Merchant')).toHaveValue('Changed in the other tab'))
  await user.type(field('Merchant'), '!')
  await pause()
  await waitFor(() => expect(server.stored()?.merchant).toBe('Changed in the other tab!'))
})

test('a refusal is said where it is put right', async () => {
  serve(LUNCH, { 'PATCH /api/expenses/:id': () => json({ code: 'UNKNOWN_CATEGORY' }, 422) })
  const { user } = await openStored()
  await user.selectOptions(field('Category'), 'Meals')
  await pause()
  await waitFor(() => expect(field('Category')).toHaveAccessibleDescription(/This category no longer exists/))
})

test('an expense is saved for later', async () => {
  const { stored } = serve()
  const { user, location } = await byHand()
  await user.type(field('Merchant'), 'Kiosk')
  await user.click(button('Save for later'))
  await waitFor(() => expect(location()).toBe('/'))
  expect(stored()?.merchant).toBe('Kiosk')
  expect(screen.getAllByText('Expense saved')[0]).toBeInTheDocument()
  // Its date and its amount are missing.
  expect(screen.getAllByText('Find it in My expenses, under Waiting for you.')).not.toHaveLength(0)
})

test.each<[string, Partial<Expense>, string]>([
  ['complete', {}, 'Find it in My expenses, under Not sent yet.'],
  ['sent back', { reportId: SINGLE }, 'Find it in My expenses, under Waiting for you.'],
  ['in a report', { reportId: VIENNA }, 'It is in the report “Vienna customer visit”, which is not sent yet.'],
])('after "Save for later" the message names the place where the expense is (%s)', async (_, change, place) => {
  serve(
    { ...LUNCH, ...change },
    {
      [`GET /api/reports/${SINGLE}`]: () =>
        json({
          ...REPORT,
          state: 'draft',
          steps: [...REPORT.steps, { reason: 'Which project?', by: { name: 'Mia Keller' } }],
        }),
      [`GET /api/reports/${VIENNA}`]: () =>
        json({ ...REPORT, id: VIENNA, title: 'Vienna customer visit', single: false, state: 'draft', steps: [] }),
    },
  )
  const { user, location } = await openStored()
  await user.type(field('Merchant'), ' AG')
  // Out of the report where it is, without sending it.
  if (change.reportId === VIENNA) await user.selectOptions(field('Report'), '')
  await user.click(button('Save for later'))
  await waitFor(() => expect(location()).toBe('/'))
  expect(screen.getAllByText(place)).not.toHaveLength(0)
})

test('a chosen report takes the expense, which is then not sent', async () => {
  const { calls, stored } = serve(LUNCH, {
    [`GET /api/reports/${VIENNA}`]: () =>
      json({ ...REPORT, id: VIENNA, title: 'Vienna customer visit', single: false, state: 'draft' }),
  })
  const { user } = await openStored()
  const report = field('Report')
  expect(report).toHaveDisplayValue('No report, send it on its own')
  await user.selectOptions(report, 'Vienna customer visit')
  // Nothing moves before the button is pressed.
  await pause()
  expect(stored()?.reportId).toBeNull()
  await user.click(button('Add to the report'))
  expect(await screen.findByRole('heading', { name: 'Added to the report' })).toBeInTheDocument()
  expect(await screen.findByText(/^It is in Vienna customer visit/)).toBeInTheDocument()
  expect(stored()?.reportId).toBe(VIENNA)
  expect(calls.map(({ key }) => key)).not.toContain('POST /api/expenses/submit')
})

test('an expense that was sent cannot be sent again from its address', async () => {
  serve({ ...LUNCH, reportId: SINGLE })
  renderApp(`/expenses/${STORED}`)
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  expect(screen.getByText('Sent')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
})

test('an expense that is there already is not called a new one', async () => {
  serve(LUNCH)
  await openStored()
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Edit expense')
  expect(document.title).toBe('Edit expense – Reimbear')
})

test('an expense that came back says why, and is sent again', async () => {
  serve(
    { ...LUNCH, reportId: SINGLE },
    {
      [`GET /api/reports/${SINGLE}`]: () =>
        json({
          ...REPORT,
          state: 'draft',
          steps: [...REPORT.steps, { reason: 'Which project?', by: { name: 'Mia Keller' } }],
        }),
    },
  )
  const { user } = await openStored()
  expect(screen.getByText('Mia Keller sent this expense back')).toBeInTheDocument()
  expect(screen.getByText('Which project?')).toBeInTheDocument()
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
})

test('what was read stays under a field that says something else, and a doubt waits for an answer', async () => {
  const sure = <T,>(value: T) => ({ value, certain: true })
  reading.fields = {
    merchant: sure('Gasthaus Zum Blauen Krug'),
    merchantLatin: null,
    country: sure('CH'),
    date: { value: '2026-03-05', certain: false },
    datePrinted: '5.3.26',
    total: sure(6210),
    currency: sure('CHF'),
    taxes: sure([{ label: 'MWST', rate: 810, amount: 465 }]),
    tip: sure(null as unknown as number),
    kind: sure('meal'),
    language: 'de',
  }
  const { stored } = serve({ ...LUNCH, amount: null, lines: [], receiptId: RECEIPT })
  const { user, container } = await openStored()
  await waitFor(() => expect(button('Send')).toBeDisabled())
  expect(button('Send')).toHaveAccessibleDescription(/^One field waits for your confirmation/)
  await user.click(button('Confirm the date'))
  expect(button('Send')).toBeEnabled()

  // It is offered, and never filled in without a click.
  expect(field('Amount')).toHaveValue('')
  await user.click(button('Use it'))
  expect(field('Amount')).toHaveValue('62.10')
  expect(screen.queryByText(/^Changed by hand/)).not.toBeInTheDocument()
  await user.type(field('Amount'), '{Backspace}{Backspace}00')
  expect(screen.getByText(/^Changed by hand. On the receipt:/)).toHaveTextContent('CHF 62.10')
  await pause()
  await waitFor(() => expect(stored()).toMatchObject({ amount: 6200, confirmedFields: ['date'] }))
  expect(await axeViolations(container)).toEqual([])
})

const NEW_YORK: Expense = {
  ...LUNCH,
  country: 'US',
  currency: 'USD',
  amount: 6771,
  companyAmount: 5300,
  rateSource: 'card',
  lines: [{ vatRate: 0, gross: 6771, vat: 0 }],
  taxes: [{ label: 'State tax', rate: 400, amount: 212 }],
}
type User = ReturnType<typeof person>
async function retype(user: User, label: string, text: string) {
  await user.clear(field(label))
  await user.type(field(label), text)
}

test.each<[string, Expense, (user: User) => Promise<unknown>, Partial<Expense>]>([
  ['an amount that the card paid', NEW_YORK, (user) => retype(user, 'Amount', '70'), { amount: 7000 }],
  ['a currency', NEW_YORK, (user) => user.selectOptions(field('Currency'), 'EUR'), { currency: 'EUR' }],
  ['a country', NEW_YORK, (user) => user.selectOptions(field('Country'), 'CH'), { country: 'CH', taxes: [] }],
  ['the way abroad', LUNCH, (user) => user.selectOptions(field('Country'), 'AT'), { country: 'AT', currency: 'EUR' }],
  [
    'an amount whose split is not finished',
    LUNCH,
    async (user) => {
      await user.click(button('Add a rate'))
      await retype(user, 'Amount', '100')
    },
    { amount: 10000, lines: [] },
  ],
])('the answer to %s is lost, and that is no conflict', async (_, start, change, expected) => {
  const server = serve(start)
  const { user } = await openStored()
  server.loseAnswer()
  await change(user)
  await pause()
  expect(await screen.findByText('Your last changes are not saved')).toBeInTheDocument()
  expect(server.stored()).toMatchObject(expected)
  await user.type(field('Merchant'), ' 2')
  await pause()
  await waitFor(() => expect(server.stored()?.merchant).toBe('Gasthaus Zum Blauen Krug 2'))
  expect(server.stored()).toMatchObject(expected)
  expect(screen.queryByText(/changed since you opened it/)).not.toBeInTheDocument()
})

test('a conflict is still one after a lost answer', async () => {
  const server = serve(LUNCH, {
    'PATCH /api/expenses/:id': () => Promise.reject(new TypeError('The connection broke')),
  })
  const { user } = await openStored()
  await user.type(field('Merchant'), ' 1')
  await pause()
  server.elsewhere({ amount: 100, lines: [] })
  await user.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/^This was changed since you opened it/)).toBeInTheDocument()
  // What was typed is on this page only.
  expect(asksToClose()).toBe(true)
})

test('what a change of country dropped is said after a lost answer too', async () => {
  const server = serve(NEW_YORK)
  const { user } = await openStored()
  server.loseAnswer()
  await user.selectOptions(field('Country'), 'CH')
  await pause()
  await user.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/these taxes were taken out: State tax \(USD\s2.12\)/)).toBeInTheDocument()
  expect(screen.getByText(/^What your card was charged, CHF\s53.00, was taken out/)).toBeInTheDocument()
})

test('the VAT is saved after the answer to a first save was lost while it was being split', async () => {
  const server = serve()
  const { user } = await byHand()
  await user.type(field('Amount'), '100')
  await user.click(button('Add a rate'))
  server.loseAnswer()
  await pause()
  expect(await screen.findByText('Your last changes are not saved')).toBeInTheDocument()
  expect(server.stored()?.lines).toEqual([])
  await user.click(button('Remove rate 2'))
  await pause()
  // 100.00 × 8.1 / 108.1 = 7.4931.
  await waitFor(() => expect(server.stored()?.lines).toEqual([{ vatRate: 810, gross: 10000, vat: 749 }]))
})

test('a split that is not finished leaves the stored VAT, and is not said to be saved', async () => {
  const { saves, stored } = serve(LUNCH)
  const { user, location } = await openStored()
  expect(asksToClose()).toBe(false)
  await user.click(button('Add a rate'))
  await user.type(field('Amount 1, with VAT'), '50')
  await retype(user, 'VAT 1', '3')
  await pause()
  expect(saves()).toEqual([])
  expect(screen.getByText(/^Saved, except for: VAT\./)).toBeInTheDocument()
  expect(asksToClose()).toBe(true)

  await user.click(button('Save for later'))
  const dialog = await screen.findByRole('dialog', { name: 'Leave this page?' })
  expect(
    within(dialog)
      .getAllByRole('listitem')
      .map(({ textContent }) => textContent),
  ).toEqual(['VAT'])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(within(dialog).getByRole('button', { name: 'Stay here' }))
  expect(field('Amount 1, with VAT')).toHaveValue('50')
  expect(stored()?.lines).toEqual(LUNCH.lines)

  await user.click(button('Save for later'))
  await user.click(await screen.findByRole('button', { name: 'Leave without it' }))
  await waitFor(() => expect(location()).toBe('/'))
  expect(screen.queryByText('Expense saved')).not.toBeInTheDocument()
})

test('a new expense gets its address when the person stays on it after all', async () => {
  const { stored } = serve()
  const { user, location } = await byHand()
  await user.type(field('Merchant'), 'Kiosk')
  await user.type(field('Amount'), '100')
  await user.click(button('Add a rate'))
  await user.click(menu('Account'))
  await user.click(await screen.findByRole('button', { name: 'Stay here' }))
  await waitFor(() => expect(location()).toBe(`/expenses/${stored()?.id}`))
  expect(field('Merchant')).toHaveValue('Kiosk')
})

test('a tax without its amount is not said to be saved', async () => {
  const { stored } = serve(NEW_YORK)
  const { user } = await openStored()
  await user.click(button('Add a tax'))
  await user.type(field('Name of tax 2'), 'City tax')
  await user.type(field('Rate 2, in %'), '4.5')
  await pause()
  expect(screen.getByText(/^Saved, except for: Taxes\./)).toBeInTheDocument()
  expect(stored()?.taxes).toEqual(NEW_YORK.taxes)
  await user.type(field('Amount of tax 2'), '2.39')
  await pause()
  expect(await screen.findByText('Saved. It is not sent yet.')).toBeInTheDocument()
  expect(stored()?.taxes).toHaveLength(2)
  expect(asksToClose()).toBe(false)
})

test('another rate that cannot be read is not taken for the usual one', async () => {
  const { saves } = serve(LUNCH)
  const { user } = await openStored()
  await user.selectOptions(field('Rate 1'), 'Another rate')
  await user.type(field('Rate 1, in percent'), 'x')
  await pause()
  expect(saves()).toEqual([])
  // Not while it is typed.
  expect(field('Rate 1, in percent')).toBeValid()
  await user.tab()
  expect(field('Rate 1, in percent')).toBeInvalid()
  expect(screen.getByText('This rate is not a number. Type it like 8.25.')).toBeInTheDocument()
  await user.clear(field('Rate 1, in percent'))
  await user.type(field('Rate 1, in percent'), '8.125')
  await user.tab()
  expect(screen.getByText('A VAT rate has two decimals at most. Compare it with the receipt.')).toBeInTheDocument()
  await user.click(button('Send'))
  expect(await screen.findByText(/^Choose a rate for each line/)).toBeInTheDocument()
})

test('a year with two digits is said once the field is left, and when the expense is sent', async () => {
  const { stored, calls } = serve(LUNCH)
  const { user } = await openStored()
  fireEvent.change(field('Date'), { target: { value: '0026-03-05' } })
  expect(field('Date')).toBeValid()
  await user.click(button('Send'))
  await waitFor(() => expect(field('Date')).toHaveFocus())
  expect(field('Date')).toHaveAccessibleDescription(/^This year cannot be right/)
  expect(calls.map(({ key }) => key)).not.toContain('POST /api/expenses/submit')

  fireEvent.change(field('Date'), { target: { value: '0026-03-06' } })
  fireEvent.blur(field('Date'))
  expect(field('Date')).toHaveAccessibleDescription(/^This year cannot be right/)
  await pause()
  expect(screen.getByText(/^Saved, except for: Date\./)).toBeInTheDocument()
  expect(stored()?.spentOn).toBe('2026-03-05')
  fireEvent.change(field('Date'), { target: { value: '2026-03-06' } })
  expect(field('Date')).toBeValid()
  await pause()
  await waitFor(() => expect(stored()?.spentOn).toBe('2026-03-06'))
})

test('a page whose receipt has not arrived is held', async () => {
  serve()
  const { upload, user } = await withReceipt()
  expect(asksToClose()).toBe(true)
  await act(async () => upload.fail())
  expect(await screen.findByText('The receipt is not saved')).toBeInTheDocument()
  expect(asksToClose()).toBe(true)
  await user.click(menu('Account'))
  expect(await screen.findByText('The receipt, which did not arrive')).toBeInTheDocument()
  await user.click(button('Stay here'))
  await user.click(button('Go on without it'))
  expect(asksToClose()).toBe(false)
})

test('a page that is left while the receipt is on its way closes once it has arrived', async () => {
  const { stored } = serve()
  const { upload, user, location } = await withReceipt()
  await user.click(menu('Account'))
  expect(await screen.findByText('Once the receipt has arrived, the page closes by itself.')).toBeInTheDocument()
  expect(location()).toBe('/expenses/new')
  await act(async () => upload.answer(201, { id: RECEIPT, sameFileAs: null }))
  await waitFor(() => expect(location()).toBe('/account'))
  expect(stored()?.receiptId).toBe(RECEIPT)
})

test('a page is not left silently when the last save fails', async () => {
  let isDown = true
  const server = serve(LUNCH, {
    'PATCH /api/expenses/:id': (body) => {
      if (isDown) return Promise.reject(new TypeError('The connection broke'))
      const { version: _, ...changes } = body as Changes & { version: number }
      const changed = server.put(changes)
      server.elsewhere({})
      return json({ ...changed, version: server.stored()?.version })
    },
  })
  const { user, location } = await openStored()
  await retype(user, 'Amount', '240')
  await user.click(menu('My expenses'))
  const dialog = await screen.findByRole('dialog', { name: 'Leave this page?' })
  expect(within(dialog).getByText('Your last changes')).toBeInTheDocument()
  await user.click(button('Stay here'))
  expect(location()).toBe(`/expenses/${STORED}`)
  expect(field('Amount')).toHaveValue('240')
  isDown = false
  await user.click(menu('My expenses'))
  await waitFor(() => expect(location()).toBe('/'))
  expect(server.stored()?.amount).toBe(24000)
})

test('opening an expense changes nothing on it, and sending it sends the VAT that is proposed', async () => {
  const { saves, stored } = serve({ ...LUNCH, lines: [], missing: ['lines'] })
  const { user } = await openStored()
  await waitFor(() => expect(field('Rate 1')).toHaveDisplayValue('8.1%'))
  await pause()
  await pause()
  expect(saves()).toEqual([])
  expect(asksToClose()).toBe(false)
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  expect(stored()?.lines).toEqual(LUNCH.lines)
})

test('what the server would refuse is said beside its field, and the rest is saved', async () => {
  const { stored, saves } = serve(LUNCH)
  const { user } = await openStored()
  await retype(user, 'Merchant', 'https://kiosk.example')
  expect(field('Merchant')).toHaveAccessibleDescription(/^A name cannot hold a web address/)
  await user.selectOptions(field('Rate 1'), 'Another rate')
  await user.type(field('Rate 1, in percent'), '35')
  expect(screen.getByText(/^No VAT rate is above 30%/)).toBeInTheDocument()
  await user.selectOptions(field(/^Project/), 'Nordwind')
  await pause()
  await waitFor(() => expect(stored()?.projectId).toBe(NORDWIND))
  expect(stored()).toMatchObject({ merchant: LUNCH.merchant, lines: LUNCH.lines })
  expect(saves().map(({ body }) => body)).toEqual([{ version: 4, projectId: NORDWIND }])
  expect(screen.getByText(/^Saved, except for: Merchant and VAT\./)).toBeInTheDocument()

  // A name that was copied brings characters that nobody can see.
  await user.clear(field('Merchant'))
  await user.click(field('Merchant'))
  await user.paste('Kiosk\u200b Bern\ufeff')
  expect(field('Merchant')).toBeValid()
  await pause()
  await waitFor(() => expect(stored()?.merchant).toBe('Kiosk Bern'))
})

test('a reason is kept nowhere before the expense is sent, and the page says so', async () => {
  const finding = { kind: 'limit', level: 'warn', otherExpenseId: null, explanation: null } as const
  serve({ ...LUNCH, findings: [finding] }, {}, { findings: () => [finding] })
  const { user } = await openStored()
  const reason = field(/^Why it cost more/)
  expect(reason).toHaveAccessibleDescription(/It is not kept before that/)
  await user.type(reason, 'The fair was on.')
  expect(screen.getByText(/^Saved, except for: Your reason\./)).toBeInTheDocument()
  expect(asksToClose()).toBe(true)
  await user.selectOptions(field('Report'), 'Vienna customer visit')
  expect(screen.getByText(/^The reason that you typed does not go into the report/)).toBeInTheDocument()
  await user.selectOptions(field('Report'), '')
  await user.click(button('Save for later'))
  expect(within(await screen.findByRole('dialog')).getByText('Your reason')).toBeInTheDocument()
  await user.click(button('Stay here'))
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  expect(asksToClose()).toBe(false)
})

test('nothing is saved in another company that the person goes to', async () => {
  const [acme, bravo] = [uuid('0a01'), uuid('0a02')]
  const { saves, calls } = serve(null, {
    'GET /api/companies': () =>
      json({
        companies: [
          { id: acme, name: 'Acme', roles: ['employee'], ssoRequired: false },
          { id: bravo, name: 'Bravo', roles: ['employee'], ssoRequired: false },
        ],
      }),
  })
  const { user } = await byHand()
  await user.type(field('Merchant'), 'Kiosk')
  await pause()
  await waitFor(() => expect(saves()).toHaveLength(1))
  await user.type(field('Merchant'), ' Bern')
  await user.selectOptions(field('Company'), 'Bravo')
  await pause()
  expect(saves()).toHaveLength(1)
  expect(calls.find(({ key }) => key === 'POST /api/expenses')?.company).toBe(acme)
})

test.each([
  ['signs out', '/sign-in'],
  ['gives the browser to someone else', null],
])('nothing is saved after the person %s', async (_, address) => {
  let hasLeft = false
  const session = { user: ada, method: 'password+totp', next: null, ssoCompanyId: null }
  const { saves } = serve(LUNCH, {
    'GET /api/session': () => {
      if (!hasLeft) return json(session)
      if (address !== null) return json({ code: 'UNAUTHENTICATED' }, 401)
      return json({ ...session, user: { ...ada, id: uuid('0c04'), name: 'Bob' } })
    },
  })
  const { user, location } = await openStored()
  const merchant = field('Merchant')
  await user.type(merchant, ' 1')
  hasLeft = true
  act(() => void window.dispatchEvent(new Event('focus')))
  await waitFor(() => expect(merchant).not.toBeInTheDocument())
  if (address !== null) await waitFor(() => expect(location()).toMatch(address))
  await pause()
  expect(saves()).toEqual([])
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('what is typed and taken back leaves nothing to save, unless an answer was lost in between', async () => {
  const server = serve(LUNCH)
  const { user } = await openStored()
  await user.type(field('Merchant'), '1')
  expect(screen.getByText('Saving what you type')).toBeInTheDocument()
  await user.type(field('Merchant'), '{Backspace}')
  expect(screen.getByText('Saved. It is not sent yet.')).toBeInTheDocument()
  await pause()
  expect(server.saves()).toEqual([])

  server.loseAnswer()
  await user.type(field('Merchant'), '1')
  await pause()
  expect(await screen.findByText('Your last changes are not saved')).toBeInTheDocument()
  await user.type(field('Merchant'), '{Backspace}')
  await pause()
  await waitFor(() => expect(server.stored()).toMatchObject({ merchant: LUNCH.merchant, version: 6 }))
})

test('the draft report that the person came from is chosen beforehand, and the page says so', async () => {
  const { stored } = serve()
  const { user, location } = await byHand(`/expenses/new?report=${VIENNA}`)
  await waitFor(() => expect(field('Report')).toHaveValue(VIENNA))
  expect(field('Report')).toHaveAccessibleDescription(/You came from this report/)
  expect(button('Add to the report')).toBeInTheDocument()
  // The first save gives the page another address, and the choice stays.
  await user.type(field('Merchant'), 'Gasthaus Zum Blauen Krug')
  await pause()
  await waitFor(() => expect(location()).toBe(`/expenses/${stored()?.id}`))
  expect(field('Report')).toHaveValue(VIENNA)
  await user.selectOptions(field('Report'), '')
  expect(field('Report')).toHaveValue('')
  expect(field('Report')).not.toHaveAccessibleDescription(/You came from this report/)
  expect(button('Send')).toBeInTheDocument()
})

test('before the receipt, the page names the report, which goes along to a trip', async () => {
  serve(null, {
    'GET /api/vehicles': () => json({ vehicles: [] }),
    'GET /api/mileage/options': () => json({ options: [], source: 'country', checked: false }),
  })
  const { location } = renderApp(`/expenses/new?report=${VIENNA}`)
  expect(await screen.findByText('This expense goes into the report “Vienna customer visit”.')).toBeInTheDocument()
  await person().click(button('Add a trip by car'))
  expect(location()).toBe(`/mileage/new?report=${VIENNA}`)
})

test.each([
  ['that is no draft of the person', VIENNA, { reports: [] }],
  ['of one expense that came back', VIENNA, { reports: [{ id: VIENNA, title: 'Lunch', single: true }] }],
  ['that is no id', 'x', undefined],
])('a report %s is ignored without a word', async (_what, report, reports) => {
  serve(null, reports && { 'GET /api/reports': () => json({ ...reports, next: null, owed: null }) })
  await byHand(`/expenses/new?report=${report}`)
  expect(field('Report')).toHaveValue('')
  expect(field('Report')).not.toHaveAccessibleDescription(/You came from this report/)
  expect(screen.queryByRole('alert', { name: /./ })).not.toBeInTheDocument()
  expect(button('Send')).toBeInTheDocument()
})

describe('deleting', () => {
  const gone = () => new Response(null, { status: 204 })
  const NEXT = uuid('0a10')

  test('asks first, says what goes, and leads back to My expenses with the focus in its place', async () => {
    let isGone = false
    const loose = () => [...(isGone ? [] : [LUNCH]), { ...LUNCH, id: NEXT, merchant: 'Alpenbahn' }]
    const { calls } = serve(
      { ...LUNCH, receiptId: RECEIPT },
      {
        'GET /api/expenses': () => json({ expenses: loose(), next: null }),
        'GET /api/reports': () => json({ reports: [], next: null, owed: { amount: 0, currency: 'CHF' } }),
        'DELETE /api/expenses/:id': () => {
          isGone = true
          return gone()
        },
      },
    )
    const { location } = renderApp('/')
    const user = person()
    await user.click(await screen.findByRole('link', { name: 'Gasthaus Zum Blauen Krug' }))
    // What is typed and not saved yet does not hold the page.
    await user.type(await screen.findByLabelText('Merchant'), ' in Zurich')
    await user.click(button('Delete'))
    const dialog = within(screen.getByRole('dialog', { name: 'Delete this expense?' }))
    expect(dialog.getByText('This cannot be undone.')).toBeInTheDocument()
    expect(dialog.getByText('Its receipt goes too.')).toBeInTheDocument()
    expect(dialog.queryByText(/stays on record/)).not.toBeInTheDocument()
    expect(await axeViolations(document.body)).toEqual([])
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(calls.filter(({ key }) => key.startsWith('DELETE'))).toEqual([])

    await user.click(button('Delete'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(location()).toBe('/'))
    // The address changes a moment before the page is drawn.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getAllByText('Expense deleted')).not.toHaveLength(0)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Alpenbahn' })).toHaveFocus())
  })

  test('says what stays of an expense that was sent before', async () => {
    serve({ ...LUNCH, wasSent: true, receiptId: RECEIPT })
    const { user } = await openStored()
    await user.click(button('Delete'))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('It was sent before. What was sent then stays on record.')).toBeInTheDocument()
    expect(dialog.queryByText('Its receipt goes too.')).not.toBeInTheDocument()
  })

  test('leads back to the draft report that the expense is in', async () => {
    serve(
      { ...LUNCH, reportId: VIENNA },
      {
        [`GET /api/reports/${VIENNA}`]: () =>
          json({
            ...REPORT,
            id: VIENNA,
            title: 'Vienna customer visit',
            single: false,
            state: 'draft',
            waitingFor: [],
          }),
        'DELETE /api/expenses/:id': gone,
      },
    )
    const { user, router } = await openStored()
    await user.click(button('Delete'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/reports/${VIENNA}`))
  })

  test('that is refused leaves everything as it was, with the reason', async () => {
    serve(LUNCH, { 'DELETE /api/expenses/:id': () => json({ code: 'REPORT_NOT_DRAFT' }, 409) })
    const { user, location } = await openStored()
    await user.click(button('Delete'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await within(screen.getByRole('dialog')).findByText(/^This was already sent/)).toBeInTheDocument()
    expect(location()).toBe(`/expenses/${STORED}`)
  })

  test('cannot be cancelled any more once it is under way, and says so', async () => {
    const slow = held(gone)
    const { calls } = serve(LUNCH, { 'DELETE /api/expenses/:id': slow.answer })
    const { user, location } = await openStored()
    await user.click(button('Delete'))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('status')).toBeEmptyDOMElement()
    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    expect(dialog.getByRole('status')).toHaveTextContent('The expense is being deleted.')
    for (const name of ['Cancel', 'Close']) {
      expect(dialog.getByRole('button', { name })).toBeDisabled()
      await user.click(dialog.getByRole('button', { name }))
    }
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(location()).toBe(`/expenses/${STORED}`)

    slow.release()
    await waitFor(() => expect(location()).toBe('/'))
    expect(calls.filter(({ key }) => key.startsWith('DELETE'))).toHaveLength(1)
  })

  test('can be cancelled again after a refusal', async () => {
    serve(LUNCH, { 'DELETE /api/expenses/:id': () => json({ code: 'REPORT_NOT_DRAFT' }, 409) })
    const { user } = await openStored()
    await user.click(button('Delete'))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Delete' }))
    expect(await dialog.findByText(/^This was already sent/)).toBeInTheDocument()
    expect(dialog.getByRole('status')).toBeEmptyDOMElement()
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('is not offered before the server has the expense', async () => {
    serve()
    await byHand()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })
})

test('what was said of a finding the last time is proposed again', async () => {
  const lost = {
    kind: 'receipt-required',
    level: 'warn',
    otherExpenseId: null,
    explanation: 'The wind took it.',
  } as const
  const limit = { kind: 'limit', level: 'warn', otherExpenseId: null, explanation: 'The fair was on.' } as const
  const { calls } = serve({ ...LUNCH, wasSent: true, findings: [lost, limit] })
  const { user } = await openStored()
  expect(screen.getByRole('checkbox', { name: 'The receipt is lost' })).toBeChecked()
  expect(field('What happened?')).toHaveValue('The wind took it.')
  expect(field(/^Why it cost more/)).toHaveValue('The fair was on.')
  // It stands in its field, and nobody has typed anything that would be lost.
  expect(screen.queryByText(/^Explanation/)).not.toBeInTheDocument()
  expect(asksToClose()).toBe(false)
  await user.type(field(/^Why it cost more/), ' All hotels were full.')
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  expect(calls.find(({ key }) => key === 'POST /api/expenses/submit')?.body).toMatchObject({
    explanations: [
      { kind: 'receipt-required', text: 'The wind took it.' },
      { kind: 'limit', text: 'The fair was on. All hotels were full.' },
    ],
  })
})

test('"New expense" stays marked in the menu once the expense has an address of its own', async () => {
  serve()
  const { user, location } = await byHand()
  expect(menu('New expense')).toHaveAttribute('aria-current', 'page')
  await user.type(field('Merchant'), 'Kiosk')
  await pause()
  await waitFor(() => expect(location()).toMatch(/^\/expenses\/[0-9a-f-]{36}$/))
  expect(menu('New expense')).toHaveAttribute('aria-current', 'page')
  expect(menu('My expenses')).not.toHaveAttribute('aria-current')
})

describe('on a connection that hangs', () => {
  const hang = () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    const server = serve(LUNCH, {
      'PATCH /api/expenses/:id': async (body) => {
        await promise
        const { version: _, ...changes } = body as Changes & { version: number }
        return json({ ...server.put(changes), version: 5 })
      },
    })
    return { ...server, answer: resolve }
  }
  const SLOW = 'Your last changes are being saved'

  test('a page that is left says what it waits for, and closes once it is there', async () => {
    const { answer } = hang()
    const { user, location } = await openStored()
    await retype(user, 'Amount', '240')
    await user.click(menu('Account'))
    // A moment is nothing to speak of.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const dialog = await screen.findByRole('dialog', { name: SLOW })
    expect(dialog).toHaveTextContent('The page closes by itself once the server has them.')
    expect(await axeViolations(document.body)).toEqual([])
    expect(location()).toBe(`/expenses/${STORED}`)
    await act(async () => answer())
    await waitFor(() => expect(location()).toBe('/account'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('the wait can be broken off, to stay or to go', async () => {
    hang()
    const { user, location } = await openStored()
    await retype(user, 'Amount', '240')
    await user.click(menu('Account'))
    await user.click(
      within(await screen.findByRole('dialog', { name: SLOW })).getByRole('button', { name: 'Stay here' }),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(field('Amount')).toHaveValue('240')
    await user.click(menu('Account'))
    await user.click(await screen.findByRole('button', { name: 'Leave without waiting' }))
    await waitFor(() => expect(location()).toBe('/account'))
  })

  test('"Save for later" says it too, and can be taken back', async () => {
    const { answer } = hang()
    const { user, location } = await openStored()
    await retype(user, 'Amount', '240')
    await user.click(button('Save for later'))
    await user.click(
      within(await screen.findByRole('dialog', { name: SLOW })).getByRole('button', { name: 'Stay here' }),
    )
    await act(async () => answer())
    await pause()
    expect(location()).toBe(`/expenses/${STORED}`)
    expect(screen.queryByText('Expense saved')).not.toBeInTheDocument()
  })
})

describe('an amount that can mean two', () => {
  const DINARS: Expense = {
    ...LUNCH,
    ...{ country: 'KW', currency: 'KWD', currencyDigits: 3, amount: 50_000, tip: 5_000, companyAmount: 12_000 },
    ...{ rateSource: 'card', lines: [{ vatRate: 0, gross: 50_000, vat: 0 }] },
  }
  const isSent = (calls: readonly { key: string }[]) => calls.some(({ key }) => key === 'POST /api/expenses/submit')

  test('in the tip, where nothing would mean none, is not saved and not sent before the answer', async () => {
    const { calls, stored } = serve(DINARS)
    const { user } = await openStored()
    const tip = field(/^Tip/)
    await user.clear(tip)
    await user.type(tip, '1,284')
    await pause()
    // What the server has stays, and the page says that the tip is not saved.
    expect(stored()).toMatchObject({ tip: 5_000 })
    expect(screen.getByText(/^Saved, except for: Tip\./)).toBeInTheDocument()
    await user.click(button('Send'))
    await waitFor(() => expect(tip).toHaveFocus())
    expect(tip).toHaveAccessibleDescription(/“1,284” can be read as two amounts/)
    expect(isSent(calls)).toBe(false)

    await user.click(screen.getByRole('button', { name: /^KWD\s1\.284$/ }))
    await pause()
    expect(stored()).toMatchObject({ tip: 1_284 })
    await user.click(button('Send'))
    await screen.findByRole('heading', { name: 'Expense sent' })
  })

  test('in the total leaves the expense without one', async () => {
    const { calls, stored } = serve(DINARS)
    const { user } = await openStored()
    await user.clear(field('Amount'))
    await user.type(field('Amount'), '12.500')
    await pause()
    expect(stored()).toMatchObject({ amount: null })
    await user.click(button('Send'))
    await waitFor(() => expect(field('Amount')).toHaveFocus())
    expect(isSent(calls)).toBe(false)
  })

  test('in a tax is not taken for a row that nobody filled in', async () => {
    const { calls } = serve(DINARS)
    const { user } = await openStored()
    await user.type(field('Amount of tax 1'), '1,284')
    await pause()
    await user.click(button('Send'))
    await waitFor(() => expect(field('Amount of tax 1')).toHaveFocus())
    expect(isSent(calls)).toBe(false)
  })

  test.each(['before', 'after'])(
    'on the card goes away with the official rate, %s the person tried to send',
    async (when) => {
      const yen = { country: 'JP', currency: 'JPY', currencyDigits: 0, amount: 100_000 }
      const rated = { rate: '0.0021', rateSource: 'ec-monthly' as const, rateDay: '2026-03-01', companyAmount: 210_000 }
      const { calls } = serve(
        { ...LUNCH, ...yen, ...rated, lines: [{ vatRate: 0, gross: 100_000, vat: 0 }] },
        { 'GET /api/accounting-settings': () => json({ country: 'KW', currency: 'KWD', timeZone: 'Asia/Kuwait' }) },
      )
      const { user } = await openStored()
      await user.click(button('Use what my card was charged'))
      await user.type(field(/^What my card was charged/), '1,284')
      await pause()
      if (when === 'after') {
        await user.click(button('Send'))
        await waitFor(() => expect(field(/^What my card was charged/)).toHaveFocus())
        expect(isSent(calls)).toBe(false)
      }
      await user.click(button('Use the published rate'))
      expect(screen.queryByLabelText(/^What my card was charged/)).not.toBeInTheDocument()
      expect(screen.queryByText('Which amount do you mean?')).not.toBeInTheDocument()
      await user.click(button('Send'))
      await screen.findByRole('heading', { name: 'Expense sent' })
    },
  )

  test('in the VAT at home stays there when the person goes on, and is not replaced by that of the rate', async () => {
    const { calls } = serve({ ...DINARS, country: 'CH', lines: [{ vatRate: 810, gross: 50_000, vat: 3_746 }] })
    const { user } = await openStored()
    const vat = field('VAT 1')
    await user.clear(vat)
    await user.type(vat, '1,284')
    await user.click(field('Merchant'))
    expect(vat).toHaveValue('1,284')
    await user.click(button('Send'))
    await waitFor(() => expect(vat).toHaveFocus())
    expect(isSent(calls)).toBe(false)
  })
})
