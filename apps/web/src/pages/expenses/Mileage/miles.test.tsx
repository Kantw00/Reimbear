import { metresIn, mileageAmount } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'

// The form of a trip in a company that counts in miles.

vi.mock('../../../app/slots/Bell.tsx', () => ({ Bell: () => null }))
vi.mock('../../../app/slots/useApprovalsWaiting.ts', () => ({ useApprovalsWaiting: () => null }))
vi.mock('../../../app/slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => null }))

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0${end}`
const CAR = {
  ...{ id: id('d01'), name: 'Blue estate', registration: 'NY 123', kind: 'car' },
  ...{ optionId: null, electric: false, archived: false },
}
const MILEAGE = { id: id('e01'), name: 'Mileage', kind: null, needsAttendees: false, position: 7, archived: false }
const TRIP_ID = id('a01')
const WAY_ID = id('b01')
// The standard mileage rate of the United States for 2027:
// https://www.irs.gov/newsroom/irs-sets-an-increase-in-the-business-standard-mileage-rate-to-765-cents-per-mile-for-2027
const RULE = { kind: 'rate' as const, perMile: '0.765', currency: 'USD', includesFuel: null, roundsUpKilometre: false }
const BY_KM = { kind: 'rate' as const, perKm: '0.5', currency: 'USD', includesFuel: null, roundsUpKilometre: false }
const optionOf = (rule: object) => ({
  ...{ id: null, vehicle: 'car', variant: null, system: null, purpose: 'any', source: 'company', rule },
  ...{ limits: { yearlyKm: null, monthlyAmount: null }, knownUntil: null },
})
const SETTINGS = {
  ...{ country: 'US', currency: 'USD', timeZone: 'America/New_York', distanceUnit: 'mile', taxMode: 'printed' },
  ...{ vatRegistered: false, retentionYears: null, secondApprovalAbove: null, secondApproverId: null },
  countryRules: { checked: false, retentionYears: null, sources: [] },
}

type Distance = { metres?: number; hundredthsOfMile?: number }
/** As the server stores it: miles that were typed have metres, and metres have miles. */
const inMiles = ({ metres, hundredthsOfMile }: Distance) => ({
  metres: metres ?? metresIn(hundredthsOfMile ?? 0),
  hundredthsOfMile: hundredthsOfMile ?? Math.round((metres ?? 0) / 16.09344),
})
const stored = (body: unknown) => ({
  ...{ version: 1, kind: 'mileage', note: null, categoryId: null, projectId: null, reportId: null, country: 'US' },
  ...{ amount: 7_650, currency: 'USD', currencyDigits: 2, companyAmount: 7_650, rate: '1', rateSource: 'same' },
  ...{ rateDay: null, datePrinted: null, missing: [], findings: [] },
  ...(body as object),
  ...inMiles(body as Distance),
})
const ALBANY = { place: 'token of Albany', text: '1 Main St, Albany', name: '1 Main St', detail: 'Albany' }
const BUFFALO = { place: 'token of Buffalo', text: '9 Lake Ave, Buffalo', name: '9 Lake Ave', detail: 'Buffalo' }

type Answers = Parameters<typeof mockApi>[0]

function open(answers: Answers = {}, address = '/mileage/new', rule: typeof RULE | typeof BY_KM = RULE) {
  const api = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: id('c03'), name: 'Luc', email: 'luc@acme.test', locale: 'en' },
        ...{ method: 'password', next: null, ssoCompanyId: null },
      }),
    'GET /api/companies': () =>
      json({ companies: [{ id: id('a99'), name: 'Acme', roles: ['employee'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json(SETTINGS),
    'GET /api/vehicles': () => json({ vehicles: [CAR] }),
    'GET /api/categories': () => json({ categories: [MILEAGE] }),
    'GET /api/accounting-settings': () => json(SETTINGS),
    'GET /api/mileage/options': () => json({ options: [optionOf(rule)], source: 'company', checked: false }),
    'POST /api/mileage/estimate': (body) => {
      const amount = mileageAmount(rule, { ...inMiles(body as Distance), metresBefore: 0 })
      return json({ amount, currency: 'USD', rule, metresBefore: 0, year: null })
    },
    'POST /api/mileage': (body) => json(stored(body), 201),
    'POST /api/expenses/submit': (body) => {
      const { expenses } = body as { expenses: { id: string }[] }
      return json({ results: expenses.map((one) => ({ id: one.id, reportId: id('f09'), code: null })) })
    },
    [`GET /api/reports/${id('f09')}`]: () => json({ total: 7_650, currency: 'USD', waitingFor: ['Mia Keller'] }),
    ...answers,
  })
  const sent = (key: string) => api.calls.filter((call) => call.key === key).map(({ body }) => body)
  return { ...renderApp(address), sent, user: userEvent.setup() }
}

const MEASURING: Answers = {
  'GET /api/maps': () => json({ on: true, provider: 'Geoapify' }),
  'POST /api/mileage/places': (body) => {
    const { text = '' } = body as { text?: string }
    return json({ places: [ALBANY, BUFFALO].filter((one) => one.text.toLowerCase().includes(text.toLowerCase())) })
  },
  'POST /api/mileage/ways': () =>
    json({
      ...{ id: WAY_ID, metres: 101_300, minutes: 70, from: ALBANY.text, to: BUFFALO.text },
      ...{ hasFerry: false, hasToll: false },
    }),
}

const distance = () => screen.findByLabelText('Distance, in miles')
const slip = () => screen.getByRole('region', { name: 'How the amount is worked out' })
const amount = () => screen.getByRole('status', { name: 'Amount' })
const button = (name: string) => screen.getByRole('button', { name })
const box = () => screen.getByRole('checkbox', { name: 'There and back' })
type User = ReturnType<typeof userEvent.setup>

async function fill(user: User, miles: string) {
  await user.type(await screen.findByLabelText('From'), 'Albany')
  await user.type(screen.getByLabelText('To'), 'Buffalo')
  await user.type(await distance(), miles)
}

test('100 miles at USD 0.765 are USD 76.50, and are sent as they were typed', async () => {
  const { user, sent } = open()
  await fill(user, '100')
  await waitFor(() => expect(amount()).toHaveTextContent(/USD.76\.50/))
  expect(within(slip()).getByRole('rowheader')).toHaveTextContent(/^100.mi at 0\.765$/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  const [body] = sent('POST /api/mileage')
  expect(body).toMatchObject({ hundredthsOfMile: 10_000, measured: null })
  expect(body).not.toHaveProperty('metres')
  expect(sent('POST /api/mileage/estimate').at(-1)).toEqual({
    ...{ vehicleId: CAR.id, spentOn: expect.any(String), hundredthsOfMile: 10_000 },
  })
})

test('there and back doubles the miles, and the tick gives back what was typed', async () => {
  const { user } = open()
  await fill(user, '30.25')
  await user.click(box())
  expect(await distance()).toHaveValue('60.5')
  await user.click(box())
  expect(await distance()).toHaveValue('30.25')
})

test.each([
  ['1284 mi', 128_400, /USD.982\.26/],
  ['1.28 mi', 128, /USD.0\.98/],
])('1,284 miles are asked about, and %s is paid only once it is chosen', async (choice, hundredthsOfMile, pays) => {
  const { user, sent } = open()
  await fill(user, '1,284')
  expect(screen.getByRole('group', { name: 'Which distance do you mean?' })).toBeInTheDocument()
  await user.click(button('Send'))
  expect(sent('POST /api/mileage/estimate')).toEqual([])
  expect(sent('POST /api/mileage')).toEqual([])
  await user.click(button(choice))
  // 1,284 x 0.765 = 982.26, and 1.28 x 0.765 = 0.9792
  await waitFor(() => expect(amount()).toHaveTextContent(pays))
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ hundredthsOfMile }])
})

test('a distance that is none is not taken, and the page says what it takes', async () => {
  const { user, sent } = open()
  await fill(user, '1,250.5')
  await user.click(button('Send'))
  expect(await distance()).toHaveAccessibleDescription(
    'Enter the distance in miles, from 0.1 to 12427. For example 30 or 30.25.',
  )
  expect(sent('POST /api/mileage')).toEqual([])
})

test('a measured way is turned into miles once, at the end, and keeps its metres', async () => {
  const { user, sent } = open(MEASURING)
  const choose = async (name: string, { text, name: line }: typeof ALBANY) => {
    await user.type(await screen.findByRole('combobox', { name }), text.slice(0, 6))
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${line}`) }))
  }
  await choose('From', ALBANY)
  await choose('To', BUFFALO)
  await waitFor(async () => expect(await distance()).toHaveValue('62.94'))
  await user.click(box())
  // 202.6 km are 125.8898 miles. Twice 62.94 would be a hundredth less.
  expect(await distance()).toHaveValue('125.89')
  expect(screen.getByText(/^Measured: 125\.89.mi by the usual road, there and back\.$/)).toBeInTheDocument()

  await user.clear(await distance())
  await user.type(await distance(), '130')
  expect(screen.getByText(/^You entered 130.mi\. Whoever approves sees both\.$/)).toBeInTheDocument()
  await user.clear(await distance())
  // Typed alike, it is what was measured.
  await user.type(await distance(), '125.89')
  expect(screen.queryByText(/^You entered/)).not.toBeInTheDocument()
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  const [body] = sent('POST /api/mileage')
  expect(body).toMatchObject({ metres: 202_600, measured: { wayId: WAY_ID, bothWays: true } })
  expect(body).not.toHaveProperty('hundredthsOfMile')
})

test('a trip that was kept is opened with its miles, and is not saved again when nothing changed', async () => {
  const trip = { vehicleId: CAR.id, from: 'Albany', to: 'Buffalo', metres: 48_683, hundredthsOfMile: 3_025 }
  const kept = { ...stored({ id: TRIP_ID, spentOn: '2026-03-04', categoryId: MILEAGE.id, version: 4 }), merchant: null }
  const answers = {
    [`GET /api/expenses/${TRIP_ID}`]: () => json({ ...kept, wasSent: false, trip: { ...trip, measured: null } }),
  }
  const { user, sent } = open(answers, `/mileage/${TRIP_ID}`)
  expect(await distance()).toHaveValue('30.25')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/expenses/submit')).toMatchObject([{ expenses: [{ id: TRIP_ID, version: 4 }] }])
})

test('a rate by the kilometre that still counts says so beside the miles', async () => {
  const { user } = open({}, '/mileage/new', BY_KM)
  await fill(user, '100')
  // 160.934 km x 0.5
  await waitFor(() => expect(amount()).toHaveTextContent(/USD.80\.47/))
  expect(within(slip()).getByRole('rowheader')).toHaveTextContent(/^100.mi at 0\.50 per km$/)
})

/** A draft that was typed in kilometres, as the server shows it since the company counts in miles. */
function openDraft(metres: number, more: Answers = {}) {
  const trip = { vehicleId: CAR.id, from: 'Albany', to: 'Buffalo', measured: null, ...inMiles({ metres }) }
  const kept = { ...stored({ id: TRIP_ID, spentOn: '2026-03-04', categoryId: MILEAGE.id, version: 4 }), merchant: null }
  const rule = { ...BY_KM, perKm: '0.75' }
  return open(
    {
      [`GET /api/expenses/${TRIP_ID}`]: () => json({ ...kept, wasSent: false, trip }),
      'GET /api/mileage/options': () => json({ options: [optionOf(rule)], source: 'company', checked: false }),
      'POST /api/mileage/estimate': (body) => {
        const sent = inMiles(body as Distance)
        // The same miles are the stored trip, whose metres count.
        const counted = sent.hundredthsOfMile === trip.hundredthsOfMile ? metres : sent.metres
        const amount = mileageAmount(rule, { metres: counted, metresBefore: 0 })
        return json({ amount, currency: 'USD', rule, metresBefore: 0, year: null })
      },
      [`PATCH /api/mileage/${TRIP_ID}`]: (body) => json({ ...stored(body), id: TRIP_ID, version: 5 }),
      ...more,
    },
    `/mileage/${TRIP_ID}`,
  )
}

test('the line of a draft that was typed in kilometres adds up to its total', async () => {
  const { user } = openDraft(1_500)
  expect(await distance()).toHaveValue('0.93')
  // 1.5 km x 0.75 = 1.125. By the metres of 0.93 miles, 1.497 km, it would be 1.12.
  await waitFor(() => expect(amount()).toHaveTextContent(/USD.1\.13/))
  expect(within(slip()).getByRole('cell')).toHaveTextContent(/^1\.13$/)
  // Another distance that is taken back is the stored one again.
  await user.type(await distance(), '5')
  await user.type(await distance(), '{Backspace}')
  await waitFor(() => expect(amount()).toHaveTextContent(/USD.1\.13/))
  expect(within(slip()).getByRole('cell')).toHaveTextContent(/^1\.13$/)
})

test('a draft of 100 metres is less than a person can type in miles, and is still saved and sent', async () => {
  const { user, sent } = openDraft(100)
  expect(await distance()).toHaveValue('0.06')
  await user.type(screen.getByLabelText(/^Reason for the trip/), 'To the post')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  const [body] = sent(`PATCH /api/mileage/${TRIP_ID}`)
  // The server takes no such distance in miles.
  expect(body).toMatchObject({ metres: 100, note: 'To the post' })
  expect(body).not.toHaveProperty('hundredthsOfMile')
})

test('a measured way of 100 metres is sent as it is', async () => {
  const { user, sent } = open({
    ...MEASURING,
    'POST /api/mileage/ways': () =>
      json({
        ...{ id: WAY_ID, metres: 100, minutes: 1, from: ALBANY.text, to: BUFFALO.text },
        ...{ hasFerry: false, hasToll: false },
      }),
  })
  await user.type(await screen.findByRole('combobox', { name: 'From' }), '1 Main')
  await user.click(await screen.findByRole('option', { name: /^1 Main St/ }))
  await user.type(await screen.findByRole('combobox', { name: 'To' }), '9 Lake')
  await user.click(await screen.findByRole('option', { name: /^9 Lake Ave/ }))
  await waitFor(async () => expect(await distance()).toHaveValue('0.06'))
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ metres: 100, measured: { wayId: WAY_ID, bothWays: false } }])
})
