import type { Role } from '@reimbear/core'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, onTestFinished, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'

vi.mock('../../../app/slots/Bell.tsx', () => ({ Bell: () => null }))
vi.mock('../../../app/slots/useApprovalsWaiting.ts', () => ({ useApprovalsWaiting: () => null }))
vi.mock('../../../app/slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => null }))
vi.mock('../MyExpenses/MyExpenses.tsx', () => ({ MyExpenses: () => <h1>My expenses</h1> }))

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0${end}`
const LUC = { id: id('c03'), name: 'Luc', email: 'luc@acme.test', locale: 'en' }
const CAR = {
  ...{ id: id('d01'), name: 'Blue estate', registration: 'ZH 123', kind: 'car' },
  ...{ optionId: null as string | null, electric: false, archived: false },
}
const MOPED = { ...CAR, id: id('d02'), name: 'Old moped', registration: 'ZH 9', kind: 'moped' }
const MILEAGE = { id: id('e01'), name: 'Mileage', kind: null, needsAttendees: false, position: 7, archived: false }
const MEALS = { ...MILEAGE, id: id('e02'), name: 'Meals', kind: 'meal', needsAttendees: true, position: 1 }
const OTHER = { ...MILEAGE, id: id('e03'), name: 'Other', position: 11 }
const DRAFT = { id: id('f01'), title: 'Lucerne team day', state: 'draft', single: false }
const TRIP_ID = id('a01')
const REPORT_ID = id('f09')

// The Swiss rate for a car since 1 January 2026:
// https://www.estv.admin.ch/dam/de/sd-web/afP1GDFr8gE3/dbst-form-lohna-wegleitung-2026-de.pdf
const SWISS = { kind: 'rate', perKm: '0.75', currency: 'CHF', includesFuel: true, roundsUpKilometre: false }
// The French scale for a car of 5 CV: https://www.service-public.gouv.fr/particuliers/actualites/A14686
const FRENCH = {
  kind: 'scale',
  currency: 'EUR',
  bands: [
    { upToKm: 5000, perKm: '0.636', plus: '0' },
    { upToKm: 20000, perKm: '0.357', plus: '1395' },
    { upToKm: null, perKm: '0.427', plus: '0' },
  ],
  ...{ includesFuel: true, roundsUpKilometre: false },
}
const option = (more: object = {}) => ({
  ...{ id: 'car', vehicle: 'car', variant: null, system: null, purpose: 'any', source: 'country', rule: SWISS },
  ...{ limits: { yearlyKm: null, monthlyAmount: null }, knownUntil: null },
  ...more,
})
const FRENCH_OPTIONS = ['4-cv', '5-cv'].map((variant) => option({ id: `car-${variant}`, variant, rule: FRENCH }))
const settings = (country = 'CH', currency = 'CHF') => ({
  ...{ country, currency, vatRegistered: true, retentionYears: 10, secondApprovalAbove: null, secondApproverId: null },
  countryRules: {
    checked: false,
    sources: [
      { topic: 'vat', url: 'https://vat.example/a', readOn: '2026-12-26', confirmed: true },
      { topic: 'mileage', url: 'https://tax.example/rates.pdf', readOn: '2026-12-26', confirmed: true },
      { topic: 'mileage', url: 'https://old.example/', readOn: '2026-12-26', confirmed: false },
    ],
  },
})

type Trip = { id: string; version: number; metres: number; [key: string]: unknown }
/** A trip as the server stores it: what was sent, at a version, with an amount of its own. */
const stored = (body: unknown, more: object = {}): Trip => ({
  ...{ version: 1, kind: 'mileage', note: null, categoryId: null, projectId: null, reportId: null, country: 'CH' },
  ...{ amount: 145_50, currency: 'CHF', currencyDigits: 2, companyAmount: 145_50, rate: '1', rateSource: 'same' },
  ...{ rateDay: null, datePrinted: null, missing: [], findings: [] },
  ...(body as Trip),
  ...more,
})

type Answers = Parameters<typeof mockApi>[0]

function open(address = '/mileage/new', answers: Answers = {}, roles: Role[] = ['employee']) {
  const company = { id: id('a99'), name: 'Acme', roles, ssoRequired: false }
  const api = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user: LUC, method: 'password', next: null, ssoCompanyId: null }),
    'GET /api/companies': () => json({ companies: [company] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/vehicles': () => json({ vehicles: [CAR, { ...CAR, id: id('d09'), name: 'Sold', archived: true }] }),
    'GET /api/categories': () => json({ categories: [MEALS, MILEAGE, OTHER] }),
    'GET /api/accounting-settings': () => json(settings()),
    'GET /api/people/me': () =>
      json({ manager: { userId: id('c04'), name: 'Mia Keller' }, substitute: null, readingSeen: true }),
    'GET /api/reports': () => json({ reports: [DRAFT], next: null }),
    'GET /api/mileage/options': () => json({ options: [option()], source: 'country', checked: false }),
    'POST /api/mileage/estimate': (body) => {
      const { metres } = body as { metres: number }
      return json({ amount: Math.round((metres * 75) / 1000), currency: 'CHF', rule: SWISS, metresBefore: 0 })
    },
    'POST /api/mileage': (body) => json(stored(body), 201),
    'POST /api/expenses/submit': (body) => {
      const { expenses } = body as { expenses: { id: string }[] }
      return json({ results: expenses.map((one) => ({ id: one.id, reportId: REPORT_ID, code: null })) })
    },
    [`GET /api/reports/${REPORT_ID}`]: () =>
      json({ total: 72_75, currency: 'CHF', waitingFor: ['Mia Keller', 'Jonas Weber'] }),
    ...answers,
  })
  const sent = (key: string) => api.calls.filter((call) => call.key === key).map(({ body }) => body)
  return { ...renderApp(address), ...api, sent, user: userEvent.setup() }
}

const amount = () => screen.getByRole('status', { name: 'Amount' })
/** The message with this title. Every field has a place of its own for errors, which is an alert too. */
const message = async (title: string) => (await screen.findByText(title)).closest<HTMLElement>('[role="alert"]')
const button = (name: string) => screen.getByRole('button', { name })

async function fill(user: ReturnType<typeof userEvent.setup>, km = '97') {
  await user.type(await screen.findByLabelText('From'), 'Basel')
  await user.type(screen.getByLabelText('To'), 'Lucerne')
  await user.type(screen.getByLabelText('Distance, in km'), km)
}

test('the return trip doubles the distance in the field, and the amount is the one of the server', async () => {
  const { user, sent } = open('/mileage/new', {
    // Not what 0.75 gives: the page shows it all the same.
    'POST /api/mileage/estimate': () => json({ amount: 145_51, currency: 'CHF', rule: SWISS, metresBefore: 0 }),
  })
  await fill(user)
  expect(screen.getByRole('heading', { level: 1, name: 'Trip by car' })).toBeInTheDocument()
  await user.click(screen.getByRole('checkbox', { name: 'There and back' }))
  expect(screen.getByLabelText('Distance, in km')).toHaveValue('194')
  await waitFor(() => expect(amount()).toHaveTextContent('CHF 145.51'))
  expect(sent('POST /api/mileage/estimate').at(-1)).toMatchObject({ vehicleId: CAR.id, metres: 194_000 })
  expect(screen.getByRole('heading', { name: 'Basel to Lucerne and back' })).toBeInTheDocument()
  expect(screen.getByRole('row')).toHaveTextContent('194 km at 0.75')
  await user.click(screen.getByRole('checkbox', { name: 'There and back' }))
  expect(screen.getByLabelText('Distance, in km')).toHaveValue('97')
  expect(document.title).toBe('Trip by car – Reimbear')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

/** What the page asks of a distance such as `12.345`. */
const question = () => screen.queryByRole('group', { name: 'Which distance do you mean?' })

test('a distance with three decimals is not read a thousand times too long, and the slip shows all of it', async () => {
  const { user, sent } = open()
  await fill(user, '12.345')
  expect(question()).toBeInTheDocument()
  expect(sent('POST /api/mileage/estimate')).toEqual([])
  await user.click(button('12.345 km'))
  expect(question()).not.toBeInTheDocument()
  expect(screen.getByLabelText('Distance, in km')).toHaveValue('12.345')
  expect(screen.getByLabelText('Distance, in km')).toHaveFocus()
  await waitFor(() => expect(screen.getByRole('row')).toHaveTextContent('12.345 km at 0.75'))
  expect(sent('POST /api/mileage/estimate').at(-1)).toMatchObject({ metres: 12_345 })
  // Once it is typed again, nobody has said what it means.
  await user.type(screen.getByLabelText('Distance, in km'), '{Backspace}5')
  expect(question()).toBeInTheDocument()
})

test('a distance that can mean two is never sent, and the field says so', async () => {
  const { user, sent } = open()
  await fill(user, '1,284')
  const field = screen.getByLabelText('Distance, in km')
  expect(field).toBeValid()
  expect(question()?.parentElement).toHaveAttribute('aria-live', 'polite')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  // The answers are the next stops, and going to them is not leaving the field.
  await user.tab()
  expect(button('1.284 km')).toHaveFocus()
  expect(field).toBeValid()
  await user.click(button('Send'))
  const words = '“1,284” can be read as two distances. Choose the one that you mean.'
  expect(field).toHaveAccessibleDescription(words)
  expect(field).toHaveFocus()
  expect(sent('POST /api/mileage')).toEqual([])
  await user.click(button('1284 km'))
  expect(field).toHaveValue('1284')
  expect(field).toBeValid()
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ metres: 1_284_000 }])
})

test('a stored distance with three decimals is not asked about', async () => {
  open(`/mileage/${TRIP_ID}`, {
    [`GET /api/expenses/${TRIP_ID}`]: () => json({ ...SAVED, trip: { ...SAVED.trip, metres: 1_284 } }),
  })
  expect(await screen.findByLabelText('Distance, in km')).toHaveValue('1.284')
  expect(question()).not.toBeInTheDocument()
})

test.each(['0,345', '48.5', '0.1', '15000'])(
  'there and back ticked, unticked and ticked again gives the same distance (%s)',
  async (km) => {
    const { user } = open()
    await fill(user, km)
    const [box, field] = [
      screen.getByRole('checkbox', { name: 'There and back' }),
      screen.getByLabelText<HTMLInputElement>('Distance, in km'),
    ]
    await user.click(box)
    const there = field.value
    await user.click(box)
    expect(field).toHaveValue(km)
    await user.click(box)
    expect(field).toHaveValue(there)
  },
)

test('a whole way that was typed after the tick comes back too, although half of it is rounded', async () => {
  const { user } = open()
  await user.type(await screen.findByLabelText('From'), 'Basel')
  const box = screen.getByRole('checkbox', { name: 'There and back' })
  await user.click(box)
  await user.type(screen.getByLabelText('Distance, in km'), '12.345')
  await user.click(button('12.345 km'))
  await user.click(box)
  expect(screen.getByLabelText('Distance, in km')).toHaveValue('6.173')
  await user.click(box)
  expect(screen.getByLabelText('Distance, in km')).toHaveValue('12.345')
})

test('a tick without a distance leaves nothing to come back to', async () => {
  const { user } = open()
  await fill(user, '97')
  const [box, field] = [
    screen.getByRole('checkbox', { name: 'There and back' }),
    screen.getByLabelText('Distance, in km'),
  ]
  await user.click(box)
  await user.clear(field)
  await user.click(box)
  await user.type(field, '194')
  await user.click(box)
  expect(field).toHaveValue('388')
})

test('a vehicle that was removed is not offered, and a category that asks for guests neither', async () => {
  open()
  const vehicle = await screen.findByLabelText<HTMLSelectElement>('Vehicle')
  expect([...vehicle.options].map(({ text }) => text)).toEqual(['Blue estate, ZH 123'])
  const category = screen.getByLabelText<HTMLSelectElement>('Category')
  expect(category).toHaveDisplayValue('Mileage')
  expect([...category.options].map(({ text }) => text)).not.toContain('Meals')
})

test('a trip is sent on its own, and the page then says who has it and does not send it again', async () => {
  const { user, sent } = open()
  await fill(user)
  await user.type(screen.getByLabelText(/^Reason for the trip/), 'Visit to a customer')
  await user.click(button('Send'))
  const title = await screen.findByRole('heading', { name: 'Expense sent' })
  expect(title).toHaveFocus()
  const [trip] = sent('POST /api/mileage') as Trip[]
  expect(trip).toMatchObject({ from: 'Basel', to: 'Lucerne', metres: 97_000, note: 'Visit to a customer' })
  expect(trip).toMatchObject({ vehicleId: CAR.id, categoryId: MILEAGE.id, reportId: null })
  // Nobody types an amount, and the page sends none.
  expect(trip).not.toHaveProperty('amount')
  expect(sent('POST /api/expenses/submit')).toEqual([{ expenses: [{ id: trip?.id, version: 1 }], explanations: [] }])
  expect(await screen.findByText(/^Mia Keller or Jonas Weber will look at it/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See where it stands' })).toHaveAttribute('href', `/reports/${REPORT_ID}`)
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(button('Enter another trip'))
  expect(await screen.findByLabelText('From')).toHaveValue('')
  await fill(user)
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  const [first, second] = sent('POST /api/mileage') as Trip[]
  expect(second?.id).not.toBe(first?.id)
})

test('the amount after sending is the one that was fixed then, and there is none before it is known', async () => {
  let answer = () => {}
  const isAsked = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { user } = open(`/mileage/${TRIP_ID}`, {
    // It was saved at 145.50, and another trip was sent meanwhile.
    ...saved({}),
    [`GET /api/reports/${REPORT_ID}`]: async () => {
      await isAsked
      return json({ total: 111_39, currency: 'CHF', waitingFor: ['Mia Keller'] })
    },
  })
  await user.click(await screen.findByRole('button', { name: 'Send' }))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(screen.getByText('Zurich to Winterthur')).toBeInTheDocument()
  expect(document.body).not.toHaveTextContent('CHF')
  answer()
  expect(await screen.findByText('Zurich to Winterthur, CHF 111.39')).toBeInTheDocument()
})

test('a new trip starts on the day of the country of the company, wherever the person is', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00Z') })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  // New Year has come to Cyprus and not to Portugal, so the day of the device is wrong for one of them in any zone.
  for (const [country, day] of [
    ['CY', '2027-01-01'],
    ['PT', '2026-12-31'],
  ] as const) {
    const { unmount } = open('/mileage/new', {
      'GET /api/accounting-settings': () => json(settings(country, 'EUR')),
    })
    expect(await screen.findByLabelText('Date')).toHaveValue(day)
    unmount()
  }
})

test('an answer lost on the way makes one expense', async () => {
  const kept = new Map<string, Trip>()
  const { user, sent } = open('/mileage/new', {
    'POST /api/mileage': (body) => {
      const { id } = body as Trip
      const known = kept.get(id)
      if (known) return json(known)
      kept.set(id, stored(body))
      throw new TypeError('The connection broke')
    },
  })
  await fill(user)
  await user.click(button('Send'))
  expect(await message('Not saved')).toHaveTextContent(/Check your connection/)
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(kept.size).toBe(1)
  expect(sent('POST /api/expenses/submit')).toHaveLength(1)
})

test('what was changed after a lost answer is saved over it', async () => {
  let kept: Trip | undefined
  const changes: unknown[] = []
  const { user } = open('/mileage/new', {
    'POST /api/mileage': (body) => {
      if (kept) return json(kept)
      kept = stored(body, { id: TRIP_ID })
      throw new TypeError('The connection broke')
    },
    [`PATCH /api/mileage/${TRIP_ID}`]: (body) => {
      changes.push(body)
      return json(stored({ ...kept, ...(body as Trip) }, { version: 2 }))
    },
  })
  await fill(user)
  await user.click(button('Send'))
  await message('Not saved')
  await user.type(screen.getByLabelText('To'), ' station')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(changes).toEqual([expect.objectContaining({ version: 1, to: 'Lucerne station' })])
})

test('a trip that a rule stops is saved, says why, and is not made twice', async () => {
  const { user, sent } = open('/mileage/new', {
    'POST /api/expenses/submit': (body) => {
      const { expenses } = body as { expenses: { id: string }[] }
      const findings = [{ kind: 'max-delay', level: 'block', otherExpenseId: null, explanation: null }]
      return json({ results: [{ id: expenses[0]?.id, reportId: null, code: 'RULE_BLOCKS', findings }] })
    },
  })
  await fill(user)
  await user.click(button('Send'))
  expect(await message('Saved, but not sent')).toHaveTextContent(/A rule of your company/)
  expect(screen.getByRole('list', { name: 'What was found' })).toHaveTextContent('To correct')
  await user.click(button('Send'))
  await waitFor(() => expect(sent('POST /api/expenses/submit')).toHaveLength(2))
  expect(sent('POST /api/mileage')).toHaveLength(1)
})

test('a trip can go into a report, which is not sent with it', async () => {
  const { user, sent } = open()
  await fill(user)
  await user.selectOptions(screen.getByLabelText('Report'), DRAFT.title)
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  await user.click(button('Add to the report'))
  expect(await screen.findByRole('heading', { name: 'Added to the report' })).toHaveFocus()
  expect(sent('POST /api/mileage')).toEqual([expect.objectContaining({ reportId: DRAFT.id })])
  expect(sent('POST /api/expenses/submit')).toEqual([])
  expect(screen.getByRole('link', { name: 'Open the report' })).toHaveAttribute('href', `/reports/${DRAFT.id}`)
})

test('without the reports, a trip can still be sent on its own', async () => {
  const { user } = open('/mileage/new', { 'GET /api/reports': () => json({ code: 'UNKNOWN' }, 500) })
  await fill(user)
  expect(screen.getByLabelText('Report')).toHaveAccessibleDescription(/could not be loaded/)
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
})

test('a trip can be kept for later', async () => {
  const { user, sent, location } = open()
  await fill(user)
  await user.click(button('Save for later'))
  expect(await screen.findByRole('heading', { name: 'My expenses' })).toBeInTheDocument()
  expect(location()).toBe('/')
  const told = screen.getByRole('region', { name: 'Notifications' })
  expect(told).toHaveTextContent(/Expense saved.*Find it in My expenses, under Not sent yet\./)
  expect(sent('POST /api/mileage')).toHaveLength(1)
  expect(sent('POST /api/expenses/submit')).toEqual([])
})

test('what is missing is said beside its field, and the first one takes the focus', async () => {
  const { user, sent } = open()
  await screen.findByLabelText('From')
  await user.type(screen.getByLabelText('From'), 'Basel')
  await user.type(screen.getByLabelText('Distance, in km'), 'far')
  await user.click(button('Send'))
  expect(screen.getByLabelText('To')).toHaveFocus()
  expect(screen.getByLabelText('To')).toHaveAccessibleDescription('Enter where the trip ended.')
  expect(screen.getByLabelText('Distance, in km')).toBeInvalid()
  expect(screen.getByLabelText('From')).toBeValid()
  expect(sent('POST /api/mileage')).toEqual([])
})

test('a day to come is refused beside the date', async () => {
  const { user } = open('/mileage/new', {
    'POST /api/mileage/estimate': () => json({ code: 'DATE_IN_FUTURE' }, 422),
  })
  await fill(user)
  await waitFor(() => expect(screen.getByLabelText('Date')).toBeInvalid())
  expect(screen.getByLabelText('Date')).toHaveAccessibleDescription(/This date is in the future/)
})

const NO_RATE: Answers = {
  'GET /api/vehicles': () => json({ vehicles: [MOPED] }),
  'POST /api/mileage/estimate': () => json({ code: 'MILEAGE_RATE_MISSING' }, 422),
}

test('without a rate, a person reads who can set one', async () => {
  const { user } = open('/mileage/new', NO_RATE)
  expect(await screen.findByRole('heading', { level: 1, name: 'Trip by moped' })).toBeInTheDocument()
  await fill(user)
  const missing = (await message('No rate for this trip')) as HTMLElement
  await waitFor(() => expect(missing).toHaveTextContent(/Ask Mia Keller to set it/))
  expect(within(missing).queryByRole('link')).not.toBeInTheDocument()
})

test('without a rate, whoever may set one finds the way to it', async () => {
  const { user } = open('/mileage/new', NO_RATE, ['manager'])
  await fill(user)
  const missing = (await message('No rate for this trip')) as HTMLElement
  expect(within(missing).getByRole('link', { name: 'Set a rate' })).toHaveAttribute('href', '/settings/mileage')
})

test('the official rate has its source, and only whoever may change it has the way to it', async () => {
  const { user, unmount } = open()
  await fill(user)
  expect(await screen.findByText('Official rate: Switzerland')).toBeInTheDocument()
  expect(screen.getByText(/A manager, an accountant or an administrator can change it/)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Change the rate' })).not.toBeInTheDocument()
  await user.click(screen.getByText('Where this rate comes from'))
  const document = screen.getByRole('link', { name: 'tax.example/rates.pdf' })
  expect(document).toHaveAttribute('href', 'https://tax.example/rates.pdf')
  // Neither the source of another topic nor one that confirmed nothing.
  expect(screen.queryByRole('link', { name: /vat|old/ })).not.toBeInTheDocument()
  unmount()

  const manager = open('/mileage/new', {}, ['manager'])
  await fill(manager.user)
  expect(await screen.findByRole('link', { name: 'Change the rate' })).toHaveAttribute('href', '/settings/mileage')
})

test('a rate of the company names who set it, to those who may see that', async () => {
  const own = option({ id: null, source: 'company', rule: { ...SWISS, perKm: '0.8', includesFuel: null } })
  const rate = (fromDay: string, name: string) => ({
    ...{ id: id('b01'), vehicleKind: 'car', fromDay, perKm: '0.8', setBy: { id: id('c04'), name }, setAt: fromDay },
  })
  const { user } = open(
    '/mileage/new',
    {
      'GET /api/mileage/options': () => json({ options: [own], source: 'company', checked: false }),
      'GET /api/mileage/rates': () =>
        json({
          rates: [rate('2024-01-01', 'Anna Rossi'), rate('2025-02-01', 'Jonas Weber'), rate('2199-01-01', 'Nobody')],
          country: { options: [], checked: false },
        }),
    },
    ['manager'],
  )
  await fill(user)
  expect(await screen.findByText('Rate set by Acme')).toBeInTheDocument()
  expect(await screen.findByText(/Jonas Weber set this rate for Acme, for trips since 1 February 2025/)).toBeVisible()
  expect(screen.queryByText('Where this rate comes from')).not.toBeInTheDocument()
})

test('a rate that is known up to a day only, or leaves out the fuel, says so', async () => {
  const rule = { ...SWISS, includesFuel: false }
  const { user } = open('/mileage/new', {
    'GET /api/mileage/options': () =>
      json({ options: [option({ rule, knownUntil: '2020-12-31' })], source: 'country', checked: false }),
    'POST /api/mileage/estimate': () => json({ amount: 72_75, currency: 'CHF', rule, metresBefore: 0 }),
  })
  await fill(user)
  expect(await screen.findByText(/published for trips up to 31 December 2020/)).toBeInTheDocument()
  expect(screen.getByText(/does not cover the fuel/)).toBeInTheDocument()
})

test('a yearly scale shows both parts of the trip and the year, before the button that sends it', async () => {
  const { user } = open('/mileage/new', {
    'GET /api/vehicles': () => json({ vehicles: [{ ...CAR, optionId: 'car-5-cv' }] }),
    'GET /api/accounting-settings': () => json(settings('FR', 'EUR')),
    'GET /api/mileage/options': () => json({ options: FRENCH_OPTIONS, source: 'country', checked: false }),
    'POST /api/mileage/estimate': () =>
      json({ amount: 149_89, currency: 'EUR', rule: FRENCH, metresBefore: 4_862_000 }),
  })
  await fill(user, '312')
  await waitFor(() => expect(amount()).toHaveTextContent('EUR 149.89'))
  expect(screen.getByText('Official yearly scale: France, 5 CV')).toBeInTheDocument()
  expect(screen.getAllByRole('row').map((row) => row.textContent)).toEqual([
    '138 km at 0.63687.77',
    '174 km at 0.35762.12',
  ])
  const year = screen.getByRole('heading', { name: /^Your year \d{4} so far$/ })
  expect(screen.getByText(/4,862 km before this trip, 5,174 km with it/)).toHaveTextContent(
    'From 5,000 km the scale pays less for each kilometre.',
  )
  for (const one of [amount(), year]) {
    expect(one.compareDocumentPosition(button('Send')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a trip that sets the year right explains its amount in one sentence', async () => {
  const year = { metres: 8_000_000, scale: 4_251_00, paid: 1_707_00, alone: 1_707_00 }
  const { user } = open('/mileage/new', {
    'GET /api/accounting-settings': () => json(settings('FR', 'EUR')),
    'POST /api/mileage/estimate': () =>
      json({ amount: 2_544_00, currency: 'EUR', rule: FRENCH, metresBefore: 4_000_000, year }),
  })
  await fill(user, '4000')
  await waitFor(() => expect(amount()).toHaveTextContent('EUR 2,544.00'))
  // The lines still add up to the amount.
  expect(screen.getAllByRole('row').map((row) => row.textContent)).toEqual([
    '1,000 km at 0.636636.00',
    '3,000 km at 0.3571,071.00',
    'To set the year right837.00',
  ])
  expect(screen.getByText(/^Another trip of \d{4} was taken back or changed/)).toHaveTextContent(
    /the scale gives EUR.4,251\.00 for all 8,000 km, and EUR.1,707\.00 was already paid for the other trips\.$/,
  )
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a step of the scale has a line of its own', async () => {
  const { user } = open('/mileage/new', {
    'GET /api/accounting-settings': () => json(settings('FR', 'EUR')),
    // 20,000 km are worth 20,000 × 0.357 + 1,395 = 8,535 by one band, and 20,000 × 0.427 = 8,540 by the next.
    'POST /api/mileage/estimate': () => json({ amount: 8_92, currency: 'EUR', rule: FRENCH, metresBefore: 19_995_000 }),
  })
  await fill(user, '10')
  await waitFor(() => expect(amount()).toHaveTextContent('EUR 8.92'))
  expect(screen.getAllByRole('row').map((row) => row.textContent)).toEqual([
    '5 km at 0.3571.78',
    'Step of the scale at 20,000 km5.00',
    '5 km at 0.4272.14',
  ])
})

test('a first trip starts with the vehicle, whose class is asked where the rate depends on it', async () => {
  const { user, sent } = open('/mileage/new', {
    'GET /api/vehicles': () => json({ vehicles: [] }),
    'GET /api/mileage/options': () => json({ options: FRENCH_OPTIONS, source: 'country', checked: false }),
    'POST /api/vehicles': (body) => json({ ...CAR, ...(body as object) }, 201),
  })
  await fill(user)
  await user.click(button('Send'))
  expect(button('Add a vehicle')).toHaveFocus()
  expect(screen.getByText('Add the vehicle of this trip.')).toBeInTheDocument()
  await user.click(button('Add a vehicle'))
  const dialog = within(screen.getByRole('dialog', { name: 'Add a vehicle' }))
  await user.type(dialog.getByLabelText('Name'), 'Red city car')
  await user.type(dialog.getByLabelText('Registration number'), 'GE 77')
  await user.click(dialog.getByRole('button', { name: 'Save the vehicle' }))
  expect(dialog.getByLabelText('Class')).toHaveFocus()
  expect(sent('POST /api/vehicles')).toEqual([])
  await user.selectOptions(dialog.getByLabelText('Class'), '5 CV')
  expect(await axeViolations(document.body)).toEqual([])
  await user.click(dialog.getByRole('button', { name: 'Save the vehicle' }))
  expect(await screen.findByLabelText('Vehicle')).toHaveDisplayValue('Red city car, GE 77')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(sent('POST /api/vehicles')).toEqual([
    expect.objectContaining({ kind: 'car', name: 'Red city car', registration: 'GE 77', optionId: 'car-5-cv' }),
  ])
})

test('a vehicle whose class is not known leads to it, and the amount follows the change', async () => {
  let optionId: string | null = null
  const { user, sent } = open('/mileage/new', {
    'GET /api/mileage/options': () => json({ options: FRENCH_OPTIONS, source: 'country', checked: false }),
    'POST /api/mileage/estimate': () =>
      optionId === null
        ? json({ code: 'MILEAGE_RATE_MISSING' }, 422)
        : json({ amount: 61_69, currency: 'EUR', rule: FRENCH, metresBefore: 0 }),
    [`PATCH /api/vehicles/${CAR.id}`]: (body) => {
      optionId = (body as { optionId: string }).optionId
      return json({ ...CAR, ...(body as object) })
    },
  })
  await fill(user)
  await user.click(await screen.findByRole('button', { name: 'Choose the class' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.selectOptions(dialog.getByLabelText('Class'), '5 CV')
  await user.click(dialog.getByRole('button', { name: 'Save the vehicle' }))
  await waitFor(() => expect(amount()).toHaveTextContent('EUR 61.69'))
  expect(sent(`PATCH /api/vehicles/${CAR.id}`)).toEqual([expect.objectContaining({ optionId: 'car-5-cv' })])
})

test('a vehicle that is refused stays in the dialog, with the reason', async () => {
  const { user } = open('/mileage/new', {
    [`PATCH /api/vehicles/${CAR.id}`]: () => json({ code: 'INVALID_REQUEST' }, 400),
  })
  await user.click(await screen.findByRole('button', { name: 'Change this vehicle' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByLabelText('Name')).toHaveValue('Blue estate')
  await user.click(dialog.getByRole('button', { name: 'Save the vehicle' }))
  expect(await message('The vehicle was not saved')).toHaveTextContent(/Check the fields/)
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('a vehicle can be removed', async () => {
  const { user, sent } = open('/mileage/new', {
    'GET /api/vehicles': () => json({ vehicles: [CAR, MOPED] }),
    [`PATCH /api/vehicles/${CAR.id}`]: () => json({ ...CAR, archived: true }),
  })
  await user.click(await screen.findByRole('button', { name: 'Change this vehicle' }))
  await user.click(button('Remove this vehicle'))
  await waitFor(() => expect(screen.getByLabelText('Vehicle')).toHaveDisplayValue('Old moped, ZH 9'))
  expect(sent(`PATCH /api/vehicles/${CAR.id}`)).toEqual([{ archived: true }])
})

const SAVED = {
  ...stored({ id: TRIP_ID, spentOn: '2026-03-04', categoryId: OTHER.id, note: 'Fair', version: 4 }),
  ...{ merchant: null, trip: { vehicleId: CAR.id, from: 'Zurich', to: 'Winterthur', metres: 48_000 } },
}
const saved = (more: object): Answers => ({
  [`GET /api/expenses/${TRIP_ID}`]: () => json({ ...SAVED, ...more }),
  [`PATCH /api/mileage/${TRIP_ID}`]: (body) => json(stored({ ...(body as Trip), id: TRIP_ID }, { version: 5 })),
})

test('what was said of a trip the last time goes along when it is sent again', async () => {
  const finding = { kind: 'max-delay', level: 'warn', otherExpenseId: null, explanation: 'I was ill' }
  const { user, sent } = open(`/mileage/${TRIP_ID}`, saved({ findings: [finding] }))
  await user.type(await screen.findByLabelText('To'), ' station')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  // The answer to a change does not repeat what was said.
  expect(sent(`PATCH /api/mileage/${TRIP_ID}`)).toHaveLength(1)
  expect(sent('POST /api/expenses/submit')).toEqual([
    {
      expenses: [{ id: TRIP_ID, version: 5 }],
      explanations: [{ expenseId: TRIP_ID, kind: 'max-delay', text: 'I was ill' }],
    },
  ])
})

test('a trip above a limit of the policy asks why before it is sent, and only then', async () => {
  const finding = { kind: 'policy-amount', level: 'warn', otherExpenseId: null, explanation: null }
  const { user, sent } = open('/mileage/new', {
    'POST /api/mileage': (body) => json(stored(body, { findings: [finding] }), 201),
  })
  await fill(user)
  await user.click(button('Send'))
  const dialog = () => screen.findByRole('dialog', { name: 'Explain before you send' })
  await user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }))
  expect(sent('POST /api/expenses/submit')).toEqual([])
  await user.click(button('Send'))
  await user.type(within(await dialog()).getByLabelText(/^Basel – Lucerne: Above the limit/), 'The line was closed.')
  await user.click(within(await dialog()).getByRole('button', { name: 'Send' }))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toHaveLength(1)
  expect(sent('POST /api/expenses/submit')).toMatchObject([
    { explanations: [{ kind: 'policy-amount', text: 'The line was closed.' }] },
  ])
})

test('a trip that was kept opens again as it was, and is sent as it stands', async () => {
  const { user, sent } = open(`/mileage/${TRIP_ID}`, saved({}))
  expect(await screen.findByLabelText('From')).toHaveValue('Zurich')
  expect(screen.getByLabelText('Distance, in km')).toHaveValue('48')
  expect(screen.getByLabelText('Date')).toHaveValue('2026-03-04')
  expect(screen.getByLabelText('Category')).toHaveDisplayValue('Other')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  // Nothing changed, so there was nothing to save.
  expect(sent(`PATCH /api/mileage/${TRIP_ID}`)).toEqual([])
  expect(sent('POST /api/expenses/submit')).toEqual([{ expenses: [{ id: TRIP_ID, version: 4 }], explanations: [] }])
})

test('a trip there and back opens again as the whole way, which nothing offers to double', async () => {
  open(`/mileage/${TRIP_ID}`, saved({ trip: { ...SAVED.trip, metres: 312_000 } }))
  expect(await screen.findByLabelText('Distance, in km')).toHaveValue('312')
  expect(screen.queryByRole('checkbox', { name: 'There and back' })).not.toBeInTheDocument()
  expect(screen.getByText(/^The distance is the whole way\. For a return trip/)).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a stored trip is estimated as itself, so it keeps a vehicle that was removed and its place in the year', async () => {
  const { user, sent } = open(`/mileage/${TRIP_ID}`, {
    ...saved({}),
    'GET /api/vehicles': () => json({ vehicles: [{ ...CAR, archived: true }, MOPED] }),
    'POST /api/mileage/estimate': (body) => {
      const { expenseId, metres } = body as { expenseId?: string; metres: number }
      if (expenseId !== TRIP_ID) return json({ code: 'UNKNOWN_VEHICLE' }, 422)
      return json({ amount: (metres * 75) / 1000, currency: 'CHF', rule: SWISS, metresBefore: 0 })
    },
  })
  expect(await screen.findByLabelText('Vehicle')).toHaveDisplayValue('Blue estate, ZH 123')
  await waitFor(() => expect(amount()).toHaveTextContent('CHF 36.00'))
  expect(sent('POST /api/mileage/estimate')).toEqual([
    { expenseId: TRIP_ID, vehicleId: CAR.id, spentOn: '2026-03-04', metres: 48_000 },
  ])
  await user.clear(screen.getByLabelText('Distance, in km'))
  await user.type(screen.getByLabelText('Distance, in km'), '60')
  await waitFor(() => expect(amount()).toHaveTextContent('CHF 45.00'))
})

test('a trip that came back is corrected and sent on its own again, and nobody calls it a report', async () => {
  const single = { ...DRAFT, id: REPORT_ID, title: 'Zurich to Winterthur', single: true }
  const { user, sent } = open(`/mileage/${TRIP_ID}`, {
    ...saved({ reportId: REPORT_ID }),
    'GET /api/reports': () => json({ reports: [DRAFT, single], next: null }),
  })
  expect(await screen.findByLabelText('Report')).toHaveDisplayValue('No report, send it on its own')
  expect(screen.queryByRole('option', { name: single.title })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See what was said about it' })).toHaveAttribute(
    'href',
    `/reports/${REPORT_ID}`,
  )
  await user.clear(screen.getByLabelText('Distance, in km'))
  await user.type(screen.getByLabelText('Distance, in km'), '42')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent(`PATCH /api/mileage/${TRIP_ID}`)).toEqual([
    expect.objectContaining({ version: 4, metres: 42_000, reportId: REPORT_ID }),
  ])
  expect(sent('POST /api/expenses/submit')).toEqual([{ expenses: [{ id: TRIP_ID, version: 5 }], explanations: [] }])
})

test.each([
  ['refuse', 'Find it in My expenses, under Waiting for you.'],
  ['withdraw', 'Find it in My expenses, under Not sent yet.'],
])('a trip that came back (%s) is kept where My expenses shows it', async (action, place) => {
  const { user } = open(`/mileage/${TRIP_ID}`, {
    ...saved({ reportId: REPORT_ID }),
    'GET /api/reports': () => json({ reports: [{ ...DRAFT, id: REPORT_ID, single: true }], next: null }),
    [`GET /api/reports/${REPORT_ID}`]: () =>
      json({
        steps: [
          { action: 'submit', to: 'submitted' },
          { action, to: 'draft' },
        ],
      }),
  })
  await user.click(await screen.findByRole('button', { name: 'Save for later' }))
  await screen.findByRole('heading', { name: 'My expenses' })
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent(place)
})

test('a change made elsewhere is not written over, and one whose answer was lost is not in its own way', async () => {
  let there = { ...SAVED.trip, to: 'Schaffhausen' }
  const { user, sent } = open(`/mileage/${TRIP_ID}`, {
    ...saved({}),
    [`GET /api/expenses/${TRIP_ID}`]: () => json({ ...SAVED, trip: there, version: there.to === 'Olten' ? 5 : 4 }),
    [`PATCH /api/mileage/${TRIP_ID}`]: () => json({ code: 'CHANGED_MEANWHILE' }, 409),
  })
  await user.clear(await screen.findByLabelText('To'))
  await user.type(screen.getByLabelText('To'), 'Olten')
  await user.click(button('Send'))
  expect(await message('Not saved')).toHaveTextContent(/This was changed since you opened it/)
  expect(sent('POST /api/expenses/submit')).toEqual([])
  there = { ...there, to: 'Olten' }
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/expenses/submit')).toEqual([{ expenses: [{ id: TRIP_ID, version: 5 }], explanations: [] }])
})

test('a trip of a draft report is saved in it', async () => {
  const { user, location } = open(`/mileage/${TRIP_ID}`, {
    ...saved({ reportId: DRAFT.id }),
    [`GET /api/reports/${DRAFT.id}`]: () => json({ code: 'NOT_FOUND' }, 404),
  })
  await user.type(await screen.findByLabelText('To'), ' station')
  expect(screen.queryByRole('button', { name: 'Save for later' })).not.toBeInTheDocument()
  await user.click(button('Save expense'))
  await waitFor(() => expect(location()).toBe(`/reports/${DRAFT.id}`))
})

test('a trip that was sent cannot be sent again', async () => {
  open(`/mileage/${TRIP_ID}`, saved({ reportId: REPORT_ID }))
  expect(await screen.findByRole('heading', { name: 'This expense is already sent' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See where it stands' })).toHaveAttribute('href', `/reports/${REPORT_ID}`)
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
})

test('a trip that does not exist, or a purchase, is not there', async () => {
  const { unmount } = open(`/mileage/${TRIP_ID}`, {
    [`GET /api/expenses/${TRIP_ID}`]: () => json({ code: 'NOT_FOUND' }, 404),
  })
  expect(await screen.findByRole('heading', { level: 1, name: 'This trip is not there' })).toBeInTheDocument()
  unmount()
  open(`/mileage/${TRIP_ID}`, saved({ kind: 'purchase', trip: null }))
  expect(await screen.findByRole('heading', { level: 1, name: 'This trip is not there' })).toBeInTheDocument()
})

test('a page without its data says so and asks again', async () => {
  let works = false
  const { user } = open('/mileage/new', {
    'GET /api/vehicles': () => (works ? json({ vehicles: [CAR] }) : json({ code: 'UNKNOWN' }, 500)),
  })
  expect(await screen.findByRole('heading', { level: 1, name: 'Reimbear cannot be reached' })).toBeInTheDocument()
  works = true
  await user.click(button('Try again'))
  expect(await screen.findByLabelText('Vehicle')).toHaveDisplayValue('Blue estate, ZH 123')
})

test('the page speaks the language of the person', async () => {
  open('/mileage/new', {
    'GET /api/session': () =>
      json({ user: { ...LUC, locale: 'de' }, method: 'password', next: null, ssoCompanyId: null }),
  })
  fireEvent.change(await screen.findByLabelText('Strecke, in km'), { target: { value: '1250' } })
  await waitFor(() => expect(screen.getByRole('status', { name: 'Betrag' })).toHaveTextContent('937,50 CHF'))
  expect(button('Senden')).toBeInTheDocument()
})

test('the draft report that the person came from is chosen beforehand, and the page says so', async () => {
  const { user, sent } = open(`/mileage/new?report=${DRAFT.id}`)
  await fill(user)
  const report = screen.getByLabelText('Report')
  expect(report).toHaveValue(DRAFT.id)
  expect(report).toHaveAccessibleDescription(/You came from this report/)
  await user.click(button('Add to the report'))
  expect(await screen.findByRole('link', { name: 'Open the report' })).toHaveAttribute('href', `/reports/${DRAFT.id}`)
  expect(sent('POST /api/mileage')).toMatchObject([{ reportId: DRAFT.id }])
})

test.each([
  ['that is no draft of the person', { ...DRAFT, id: id('f02') }],
  ['of one expense that came back', { ...DRAFT, single: true }],
])('a report %s is ignored without a word', async (_what, report) => {
  open(`/mileage/new?report=${DRAFT.id}`, { 'GET /api/reports': () => json({ reports: [report], next: null }) })
  expect(await screen.findByLabelText('Report')).toHaveValue('')
  expect(screen.getByLabelText('Report')).not.toHaveAccessibleDescription(/You came from this report/)
  expect(button('Send')).toBeInTheDocument()
})

test('a trip is deleted after a question, and its owner is home again', async () => {
  const { user, location, sent } = open(`/mileage/${TRIP_ID}`, {
    ...saved({}),
    [`DELETE /api/expenses/${TRIP_ID}`]: () => new Response(null, { status: 204 }),
  })
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Delete this expense?' }))
  expect(dialog.queryByText(/receipt/)).not.toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(location()).toBe('/'))
  expect(sent(`DELETE /api/expenses/${TRIP_ID}`)).toHaveLength(1)
})

test('a trip that is saved and could not be sent can be deleted, and one that is not saved cannot', async () => {
  const { user, location, calls } = open('/mileage/new', {
    'POST /api/expenses/submit': () => json({ code: 'SERVER_ERROR' }, 500),
  })
  await fill(user)
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  await user.click(button('Send'))
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  const fetched = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const { method } = new Request(input, init)
    return method === 'DELETE' ? Promise.resolve(new Response(null, { status: 204 })) : fetched(input, init)
  })
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(location()).toBe('/'))
  expect(calls.filter(({ key }) => key === 'POST /api/mileage')).toHaveLength(1)
})
