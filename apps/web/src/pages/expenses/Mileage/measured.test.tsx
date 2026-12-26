import type { Role } from '@reimbear/core'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { held, json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'

vi.mock('../../../app/slots/Bell.tsx', () => ({ Bell: () => null }))
vi.mock('../../../app/slots/useApprovalsWaiting.ts', () => ({ useApprovalsWaiting: () => null }))
vi.mock('../../../app/slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => null }))

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0${end}`
const CAR = {
  ...{ id: id('d01'), name: 'Blue estate', registration: 'ZH 123', kind: 'car' },
  ...{ optionId: null, electric: false, archived: false },
}
const MOTORCYCLE = { ...CAR, id: id('d02'), name: 'Red motorcycle', registration: 'ZH 9', kind: 'motorcycle' }
const MILEAGE = { id: id('e01'), name: 'Mileage', kind: null, needsAttendees: false, position: 7, archived: false }
const TRIP_ID = id('a01')
const WAY_ID = id('b01')
const RULE = { kind: 'rate', perKm: '0.75', currency: 'CHF', includesFuel: true, roundsUpKilometre: false }

const placeOf = (name: string, town: string) => ({
  ...{ place: `token of ${name}`, text: `${name}, ${town}`, name, detail: `${town}, Switzerland` },
})
const STATION = placeOf('Bahnhofplatz 1', '4051 Basel')
const MARKET = placeOf('Marktplatz 9', '4001 Basel')
const FAIR = placeOf('Horwerstrasse 87', '6005 Lucerne')
const LAST = placeOf('Bundesplatz 3', '3011 Bern')
const ALL = [STATION, MARKET, FAIR, LAST]

type Trip = { id: string; metres: number; [key: string]: unknown }
const stored = (body: unknown, more: object = {}) => ({
  ...{ version: 1, kind: 'mileage', note: null, categoryId: null, projectId: null, reportId: null, country: 'CH' },
  ...{ amount: 72_75, currency: 'CHF', currencyDigits: 2, companyAmount: 72_75, rate: '1', rateSource: 'same' },
  ...{ rateDay: null, datePrinted: null, missing: [], findings: [] },
  ...(body as Trip),
  ...more,
})
/** A trip that was kept, from the station to the fair. */
const kept = (trip: object) =>
  stored(
    { id: TRIP_ID, spentOn: '2026-03-04', categoryId: MILEAGE.id, version: 4, wasSent: false },
    { merchant: null, trip: { vehicleId: CAR.id, from: STATION.text, to: FAIR.text, metres: 97_000, ...trip } },
  )
const MEASURED = { wayId: WAY_ID, bothWays: false, metres: 97_000, provider: 'Geoapify', measuredAt: '2026-03-04' }

const wayOf = (body: unknown, more: object = {}) => {
  const { from, to } = body as { from: string; to: string }
  const textOf = (place: string) => ALL.find((one) => one.place === place)?.text
  return json({
    ...{ id: WAY_ID, metres: 97_000, minutes: 70, from: textOf(from), to: textOf(to), hasFerry: false },
    ...{ hasToll: false, ...more },
  })
}

type Answers = Parameters<typeof mockApi>[0]

function open(answers: Answers = {}, address = '/mileage/new', roles: Role[] = ['employee']) {
  const asked: Record<string, string>[] = []
  const api = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: id('c03'), name: 'Luc', email: 'luc@acme.test', locale: 'en' },
        ...{ method: 'password', next: null, ssoCompanyId: null },
      }),
    'GET /api/companies': () => json({ companies: [{ id: id('a99'), name: 'Acme', roles, ssoRequired: false }] }),
    'GET /api/vehicles': () => json({ vehicles: [CAR, MOTORCYCLE] }),
    'GET /api/categories': () => json({ categories: [MILEAGE] }),
    'GET /api/mileage/options': () => json({ options: [], source: 'country', checked: false }),
    'POST /api/mileage/estimate': () => json({ amount: 72_75, currency: 'CHF', rule: RULE, metresBefore: 0 }),
    'GET /api/maps': () => json({ on: true, provider: 'Geoapify' }),
    'POST /api/mileage/places': (body) => {
      const { text } = body as { text?: string }
      asked.push(body as Record<string, string>)
      if (text === undefined) return json({ places: [LAST] })
      return json({ places: ALL.filter((one) => one.text.toLowerCase().includes(text.toLowerCase())) })
    },
    'POST /api/mileage/ways': (body) => wayOf(body),
    'POST /api/mileage': (body) => json(stored(body), 201),
    'POST /api/expenses/submit': (body) => {
      const { expenses } = body as { expenses: { id: string }[] }
      return json({ results: expenses.map((one) => ({ id: one.id, reportId: id('f09'), code: null })) })
    },
    [`GET /api/reports/${id('f09')}`]: () => json({ total: 72_75, currency: 'CHF', waitingFor: ['Mia Keller'] }),
    ...answers,
  })
  const sent = (key: string) => api.calls.filter((call) => call.key === key).map(({ body }) => body)
  return { ...renderApp(address), sent, asked, user: userEvent.setup() }
}
type User = ReturnType<typeof userEvent.setup>

const from = () => screen.findByRole('combobox', { name: 'From' })
const to = () => screen.findByRole('combobox', { name: 'To' })
const distance = () => screen.getByLabelText<HTMLInputElement>('Distance, in km')
/** The only address that is proposed. The other lists of the form have options too. */
const option = async () => within(await screen.findByRole('listbox')).getByRole('option')
const button = (name: string) => screen.getByRole('button', { name })
const box = () => screen.getByRole('checkbox', { name: 'There and back' })

async function choose(user: User, field: HTMLElement, typed: string, { name }: typeof STATION) {
  await user.clear(field)
  await user.type(field, typed)
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }))
}

async function chooseBoth(user: User) {
  await choose(user, await from(), 'bahnhof', STATION)
  await choose(user, await to(), 'horwer', FAIR)
}

test('two addresses that are chosen fill in the distance, which is sent with the way that it comes from', async () => {
  const { user, sent } = open()
  await chooseBoth(user)
  expect(await from()).toHaveValue(STATION.text)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  expect(screen.getByText(/^Measured: 97.km by the usual road\.$/)).toBeInTheDocument()
  expect(sent('POST /api/mileage/ways')).toEqual([{ from: STATION.place, to: FAIR.place, vehicleKind: 'car' }])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toEqual([
    expect.objectContaining({
      ...{ from: STATION.text, to: FAIR.text, metres: 97_000 },
      measured: { wayId: WAY_ID, bothWays: false },
    }),
  ])
})

test('there and back doubles the measured distance, before and after it comes', async () => {
  const way = held(() => json({}))
  const { user, sent } = open({
    'POST /api/mileage/ways': async (body) => {
      await way.answer()
      return wayOf(body, { hasFerry: true, hasToll: true })
    },
  })
  await chooseBoth(user)
  await user.click(box())
  expect(screen.getByText('Measuring the distance.')).toBeInTheDocument()
  way.release()
  await waitFor(() => expect(distance()).toHaveValue('194'))
  expect(screen.getByText(/^Measured: 194.km by the usual road, there and back\./)).toHaveTextContent(
    'It has a toll and takes a ferry: the crossing can be counted in the distance, which you can correct.',
  )
  await user.click(box())
  expect(distance()).toHaveValue('97')
  await user.click(box())
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ metres: 194_000, measured: { wayId: WAY_ID, bothWays: true } }])
})

test('with a ferry, one sentence says that the crossing can be counted and that the distance can be corrected', async () => {
  const { user } = open({ 'POST /api/mileage/ways': (body) => wayOf(body, { hasFerry: true }) })
  await chooseBoth(user)
  expect(await screen.findByText(/^Measured: 97.km/)).toHaveTextContent(
    /usual road\. It takes a ferry: the crossing can be counted in the distance, which you can correct\.$/,
  )
})

test('addresses are asked for after three characters and a pause, in the language of the person', async () => {
  const { user, asked } = open()
  const field = await from()
  await user.type(field, 'ba')
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
  expect(asked.filter(({ text }) => text !== undefined)).toEqual([])
  await user.type(field, 'hnhof')
  expect(await option()).toHaveTextContent('Bahnhofplatz 14051 Basel, Switzerland')
  expect(asked.filter(({ text }) => text !== undefined)).toEqual([{ text: 'bahnhof', language: 'en' }])
})

test('an empty field shows the places of the last trips', async () => {
  const { user, asked } = open()
  await user.click(await from())
  const list = await screen.findByRole('listbox', { name: 'Places of your last trips' })
  await user.click(within(list).getByRole('option', { name: /^Bundesplatz 3/ }))
  expect(await from()).toHaveValue(LAST.text)
  expect(await from()).toHaveFocus()
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(asked).toEqual([{ language: 'en' }])
})

test('the list is used from the keyboard, and Enter does not send the trip while it is open', async () => {
  const { user, sent } = open()
  const field = await from()
  await user.type(field, 'basel')
  await screen.findByRole('listbox', { name: 'Addresses' })
  expect(field).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('2 addresses. Choose one with the arrow keys.')).toBeInTheDocument()
  const active = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '')
  expect(active()).toBeNull()
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(active()).toHaveTextContent(/^Marktplatz 9/)
  expect(active()).toHaveAttribute('aria-selected', 'true')
  await user.keyboard('{ArrowDown}')
  expect(active()).toHaveTextContent(/^Bahnhofplatz 1/)
  await user.keyboard('{ArrowUp}')
  expect(active()).toHaveTextContent(/^Marktplatz 9/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.keyboard('{Enter}')
  expect(field).toHaveValue(MARKET.text)
  expect(field).toHaveFocus()
  expect(field).toHaveAttribute('aria-expanded', 'false')

  const other = await to()
  await user.type(other, 'lucerne')
  await screen.findByRole('listbox')
  await user.keyboard('{Enter}')
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(other).toHaveValue('lucerne')
  expect(screen.queryByText('Enter the distance in km', { exact: false })).not.toBeInTheDocument()
  await user.keyboard('{ArrowDown}')
  await screen.findByRole('listbox')
  await user.keyboard('{ArrowDown}{Tab}')
  expect(other).toHaveValue(FAIR.text)
  expect(other).not.toHaveFocus()
  await waitFor(() => expect(distance()).toHaveValue('97'))
  expect(sent('POST /api/mileage')).toEqual([])
})

test('Escape closes the list and keeps what was typed, and so does leaving the field', async () => {
  const { user } = open()
  const field = await from()
  await user.type(field, 'basel')
  await screen.findByRole('listbox')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(field).toHaveValue('basel')
  await user.type(field, ' ')
  await user.type(field, '{Backspace}')
  await screen.findByRole('listbox')
  await user.tab()
  // The next field is empty, and shows the places of the last trips.
  expect(screen.queryByRole('listbox', { name: 'Addresses' })).not.toBeInTheDocument()
  expect(field).toHaveValue('basel')
})

test('an answer that comes late does not take the place of what was typed since', async () => {
  const [slow, way] = [held(() => json({ places: [STATION] })), held(() => json({}))]
  const { user } = open({
    'POST /api/mileage/places': (body) => {
      const { text } = body as { text?: string }
      if (text === 'bahnhof') return slow.answer()
      return json({ places: text === undefined ? [] : [text.startsWith('horwer') ? FAIR : MARKET] })
    },
    'POST /api/mileage/ways': async (body) => {
      await way.answer()
      return wayOf(body)
    },
  })
  const field = await from()
  await user.type(field, 'bahnhof')
  await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
  await user.clear(field)
  await user.type(field, 'marktplatz')
  expect(await option()).toHaveTextContent(/^Marktplatz 9/)
  await act(async () => slow.release())
  expect(within(screen.getByRole('listbox')).getByRole('option')).toHaveTextContent(/^Marktplatz 9/)
  await user.click(within(screen.getByRole('listbox')).getByRole('option'))

  await choose(user, await to(), 'horwer', FAIR)
  await user.type(distance(), '120')
  await act(async () => way.release())
  expect(await screen.findByText(/^Measured: 97.km/)).toBeInTheDocument()
  expect(distance()).toHaveValue('120')
})

test('another distance stands beside the measured one, which one button takes back', async () => {
  const { user, sent } = open()
  await chooseBoth(user)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  const note = screen.getByLabelText(/^Reason for the trip/)
  expect(note).not.toHaveAccessibleDescription()
  await user.clear(distance())
  await user.type(distance(), '120')
  expect(screen.getByText(/^Measured: 97.km/)).toBeInTheDocument()
  expect(screen.getByText(/^You entered 120.km\. Whoever approves sees both\.$/)).toBeInTheDocument()
  expect(note).toHaveAccessibleDescription(/A reason helps, such as a detour\.$/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(button('Use the measured distance'))
  expect(distance()).toHaveValue('97')
  expect(distance()).toHaveFocus()
  expect(screen.queryByText(/^You entered/)).not.toBeInTheDocument()
  expect(note).not.toHaveAccessibleDescription()

  await user.clear(distance())
  await user.type(distance(), '120')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ metres: 120_000, measured: { wayId: WAY_ID, bothWays: false } }])
})

test('another place or another kind of vehicle measures again', async () => {
  const slow = held(() => json({}))
  const { user, sent } = open({
    'POST /api/mileage/ways': async (body) => {
      const { to, vehicleKind } = body as { to: string; vehicleKind: string }
      if (to === MARKET.place) await slow.answer()
      return wayOf(body, { metres: vehicleKind === 'motorcycle' ? 95_000 : to === MARKET.place ? 1_200 : 97_000 })
    },
  })
  await chooseBoth(user)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  await user.selectOptions(screen.getByLabelText('Vehicle'), MOTORCYCLE.id)
  await waitFor(() => expect(distance()).toHaveValue('95'))
  await user.selectOptions(screen.getByLabelText('Vehicle'), CAR.id)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  // Text that is changed is no longer a chosen place: the measure goes, and the distance stays.
  await user.type(await to(), 'x')
  expect(screen.queryByText(/^Measured:/)).not.toBeInTheDocument()
  expect(distance()).toHaveValue('97')
  await user.click(box())
  expect(distance()).toHaveValue('194')
  await user.click(box())
  await choose(user, await to(), 'marktplatz', MARKET)
  // Nobody can send it for the new way while that one is measured.
  expect(screen.getByText('Measuring the distance.')).toBeInTheDocument()
  expect(distance()).toHaveValue('')
  slow.release()
  await waitFor(() => expect(distance()).toHaveValue('1.2'))
  expect(sent('POST /api/mileage/ways')).toHaveLength(4)
})

test('a distance that was typed before the places were chosen stays beside the measured one', async () => {
  const { user } = open()
  await user.type(await screen.findByLabelText('Distance, in km'), '120')
  await chooseBoth(user)
  expect(await screen.findByText(/^Measured: 97.km/)).toBeInTheDocument()
  expect(distance()).toHaveValue('120')
  expect(screen.getByText(/^You entered 120.km\./)).toBeInTheDocument()
  await user.click(button('Use the measured distance'))
  expect(distance()).toHaveValue('97')
})

test('a distance that a person typed stays when a place or the vehicle changes', async () => {
  const { user } = open({
    'POST /api/mileage/ways': (body) =>
      wayOf(body, { metres: (body as { to: string }).to === MARKET.place ? 1_200 : 97_000 }),
  })
  await chooseBoth(user)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  await user.clear(distance())
  await user.type(distance(), '120')
  await user.selectOptions(screen.getByLabelText('Vehicle'), MOTORCYCLE.id)
  expect(await screen.findByText(/^Measured: 97.km/)).toBeInTheDocument()
  expect(distance()).toHaveValue('120')
  await choose(user, await to(), 'marktplatz', MARKET)
  expect(await screen.findByText(/^Measured: 1\.2.km/)).toBeInTheDocument()
  expect(distance()).toHaveValue('120')
  await user.click(button('Use the measured distance'))
  expect(distance()).toHaveValue('1.2')
})

test('a distance that was emptied stays empty until the next measure fills it in', async () => {
  const { user } = open()
  await chooseBoth(user)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  await user.clear(distance())
  expect(distance()).toHaveValue('')
  await user.type(await to(), 'x')
  expect(distance()).toHaveValue('')
  await choose(user, await to(), 'horwer', FAIR)
  await waitFor(() => expect(distance()).toHaveValue('97'))
  await user.type(await to(), 'x')
  await user.clear(distance())
  expect(distance()).toHaveValue('')
})

test.each([
  ['NO_WAY', 422, /^There is no road between these two addresses for this vehicle\./],
  ['MAPS_LIMIT', 422, /^Your company has reached the limit of today/],
  ['MAPS_DOWN', 503, /^The service that measures distances does not answer\./],
  ['UNKNOWN_PLACE', 422, /^These addresses were chosen too long ago/],
])('without a measure (%s) the page says why, and the distance is typed', async (code, status, words) => {
  const { user, sent } = open({ 'POST /api/mileage/ways': () => json({ code }, status) })
  await user.type(await screen.findByLabelText('Distance, in km'), '98')
  await chooseBoth(user)
  expect(await screen.findByText(words)).toBeInTheDocument()
  expect(distance()).toHaveValue('98')
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ from: STATION.text, metres: 98_000, measured: null }])
})

test('places that are typed by hand are kept, and the page says what was not found', async () => {
  const { user, sent } = open()
  await user.type(await from(), 'Our old workshop')
  expect(await screen.findByText('No address found. What you typed stays.', { selector: 'p' })).toBeInTheDocument()
  await user.type(await to(), 'The fair')
  await user.type(distance(), '12')
  expect(screen.getByText(/^The distance is not measured, because an address was not found\./)).toBeInTheDocument()
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([
    { from: 'Our old workshop', to: 'The fair', metres: 12_000, measured: null },
  ])
  expect(sent('POST /api/mileage/ways')).toEqual([])
})

test('what was not found is said of the text that it is about, and not of the next one', async () => {
  const slow = held(() => json({ places: [STATION, MARKET] }))
  const { user } = open({
    'POST /api/mileage/places': (body) =>
      (body as { text?: string }).text === 'basel' ? slow.answer() : json({ places: [] }),
  })
  const nothing = () => screen.queryByText('No address found. What you typed stays.', { selector: 'p' })
  await user.type(await from(), 'basl')
  await waitFor(() => expect(nothing()).toBeInTheDocument())
  await user.type(await from(), '{Backspace}el')
  expect(nothing()).not.toBeInTheDocument()
  await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
  await act(async () => slow.release())
  await screen.findByRole('listbox', { name: 'Addresses' })
  await user.type(distance(), '12')
  await user.click(await to())
  await user.paste('Lucerne')
  await user.click(distance())
  expect(screen.getByText(/^To have the distance measured, choose both addresses/)).toBeInTheDocument()
})

test('when the search does not answer, the page says so once both places are typed, and nothing blocks', async () => {
  const { user } = open({ 'POST /api/mileage/places': () => json({ code: 'MAPS_DOWN' }, 503) })
  await user.type(await from(), 'Basel')
  await screen.findAllByText(/^The service that measures distances does not answer\./)
  await user.type(await to(), 'Lucerne')
  await user.type(distance(), '97')
  expect(screen.getByText(/^The service that measures distances does not answer\./)).toBeInTheDocument()
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
})

test('people read who receives the addresses before the fields, with the attribution that the provider asks for', async () => {
  open()
  const words = await screen.findByText(/^What you type in “From” and “To” goes to Geoapify/)
  expect(words).toHaveTextContent('Your name is not sent.')
  expect(words.compareDocumentPosition(await from()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Powered by Geoapify' })).toHaveAttribute('href', 'https://www.geoapify.com/')
  expect(screen.getByRole('link', { name: '© OpenStreetMap contributors' })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/copyright',
  )
})

test('a measured trip opens again with its way, and is sent as it stands', async () => {
  const { user, sent } = open(
    {
      [`GET /api/expenses/${TRIP_ID}`]: () =>
        json(kept({ metres: 194_000, measured: { ...MEASURED, bothWays: true, metres: 194_000 } })),
    },
    `/mileage/${TRIP_ID}`,
  )
  expect(await from()).toHaveValue(STATION.text)
  expect(box()).toBeChecked()
  expect(distance()).toHaveValue('194')
  expect(screen.getByText(/^Measured: 194.km by the usual road, there and back\.$/)).toBeInTheDocument()
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage/ways')).toEqual([])
  expect(sent('POST /api/expenses/submit')).toHaveLength(1)
})

test('a measured trip whose place changes is no longer measured, until an address is chosen for each', async () => {
  const { user, sent } = open(
    {
      [`GET /api/expenses/${TRIP_ID}`]: () => json(kept({ measured: MEASURED })),
      [`PATCH /api/mileage/${TRIP_ID}`]: (body) => json(stored({ ...(body as Trip), id: TRIP_ID }, { version: 5 })),
    },
    `/mileage/${TRIP_ID}`,
  )
  await user.type(await to(), ' hall 2')
  expect(screen.queryByText(/^Measured:/)).not.toBeInTheDocument()
  expect(distance()).toHaveValue('97')
  await user.click(distance())
  expect(screen.getByText(/^To have the distance measured, choose both addresses from the list\./)).toBeInTheDocument()
  await user.click(button('Save for later'))
  await waitFor(() => expect(sent(`PATCH /api/mileage/${TRIP_ID}`)).toHaveLength(1))
  expect(sent(`PATCH /api/mileage/${TRIP_ID}`)).toMatchObject([
    { to: `${FAIR.text} hall 2`, metres: 97_000, measured: null },
  ])
})

test('without the service, the fields are as before and only an administrator reads that it can be set up', async () => {
  const off = { 'GET /api/maps': () => json({ on: false, provider: 'Geoapify' }) }
  const { user, unmount, sent } = open(off)
  await user.type(await screen.findByRole('textbox', { name: 'From' }), 'Basel')
  await user.type(screen.getByRole('textbox', { name: 'To' }), 'Lucerne')
  await user.type(distance(), '97')
  expect(screen.queryByText(/Geoapify|measure/)).not.toBeInTheDocument()
  await user.click(button('Send'))
  await screen.findByRole('heading', { name: 'Expense sent' })
  expect(sent('POST /api/mileage')).toMatchObject([{ measured: null }])
  unmount()

  open(
    { 'GET /api/maps': () => json({ on: false, provider: 'Geoapify', state: 'off', keyOf: 'company' }) },
    undefined,
    ['admin'],
  )
  expect(await screen.findByRole('link', { name: 'Set it up' })).toHaveAttribute(
    'href',
    '/settings/mileage#trip-distance',
  )
})

test('the list closes when a choice is made with a finger, and the field keeps its text', async () => {
  const { user } = open()
  const field = await from()
  await user.type(field, 'bahnhof')
  const address = await option()
  // The browser takes the focus away from the field when this is not prevented.
  expect(fireEvent.mouseDown(address)).toBe(false)
  await user.click(address)
  expect(field).toHaveValue(STATION.text)
})
