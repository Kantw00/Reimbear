import type { Role } from '@reimbear/core'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { held, json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { i18n } from '../../../i18n/index.ts'
import type { FoundPlace, FoundPlaces, PolicySheet, Trip } from './policyRoutes.ts'

vi.mock('../../../app/slots/Bell.tsx', () => ({ Bell: () => null }))
vi.mock('../../../app/slots/useApprovalsWaiting.ts', () => ({ useApprovalsWaiting: () => null }))
vi.mock('../../../app/slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => null }))

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0${end}`
const TAXI = id('e01')
const TRAINING = id('e02')

const SHEET: PolicySheet = {
  ...{ isSet: true, changedOn: '2026-12-01', currency: 'CHF', from: 'Geneva', distanceUnit: 'km' },
  rules: {
    meals: {
      level: 'warn',
      amounts: [
        { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 },
        { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: 3_500, day: null },
      ],
    },
    guests: { level: 'warn', amount: 8_000 },
    hotels: { level: 'warn' },
    hotelBooking: { level: null, days: null },
    shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
    longFlight: { level: 'inform', days: 30, travelClass: 'premium-economy' },
    longFlightFromKm: 3_500,
    city: { country: 'CH', city: 'Geneva', cityId: 1 },
    train: { level: 'inform', travelClass: 'second' },
    limits: [
      { categoryId: TAXI, unit: 'expense', amount: 5_000, level: 'block' },
      { categoryId: TRAINING, unit: 'year', amount: 100_000, level: 'warn' },
    ],
    receipt: { level: 'warn', above: 2_000 },
    delay: { level: 'warn', days: 90 },
    duplicate: { level: 'warn' },
    neverPaid: ['Fines', 'The minibar'],
    words: 'Take the train.\nSecond class.',
  },
  nights: { elsewhere: 18_000, places: 2 },
  categories: [
    { id: TAXI, name: 'Taxi', archived: false },
    { id: TRAINING, name: 'Training', archived: false },
  ],
  team: null,
  ask: { manager: 'Mia Keller', administrators: ['Anna Rossi'] },
}
const NO_RULES: PolicySheet['rules'] = {
  meals: { level: null, amounts: [{ country: null, breakfast: null, lunch: null, dinner: null, day: null }] },
  ...{ guests: { level: null, amount: null }, hotels: { level: null }, hotelBooking: { level: null, days: null } },
  shortFlight: { level: null, days: null, travelClass: null },
  longFlight: { level: null, days: null, travelClass: null },
  ...{ longFlightFromKm: 3_500, city: null, train: { level: null, travelClass: null }, limits: [], words: null },
  ...{ receipt: { level: null, above: null }, delay: { level: null, days: null }, duplicate: { level: null } },
  neverPaid: [],
}

const LISBON: FoundPlace = {
  ...{ country: 'PT', countryName: 'Portugal', city: 'Lisbon', cityId: 2, region: null, night: 16_000 },
}
const NEW_YORK: FoundPlace = {
  ...{ country: 'US', countryName: 'United States', city: 'New York', cityId: 3, region: null, night: 32_000 },
}
const PORTO: FoundPlace = { ...LISBON, city: 'Porto', cityId: 4, night: 18_000 }
const PORTUGAL: FoundPlace = { ...PORTO, city: null, cityId: null }
const OWN: FoundPlaces = { currency: 'CHF', places: [LISBON, NEW_YORK], elsewhere: 18_000 }

const counted = (amount: number) => ({ amount, by: 'country' as const, isOfTeam: false })
const SHORT: Trip['flights'][number] = {
  ...{ length: 'short', level: 'inform', days: 7, travelClass: 'economy', isOfTeam: false },
  ...{ lastDay: null, hasPassed: null },
}
const LONG: typeof SHORT = { ...SHORT, length: 'long', days: 30, travelClass: 'premium-economy' }
const { night: _, ...lisbon } = LISBON
const TO_LISBON: Trip = {
  ...{ isSet: true, currency: 'CHF', from: 'Geneva', distanceUnit: 'km', team: null, isHome: false, hotelDays: null },
  place: { ...lisbon, distanceKm: 1_501 },
  night: {
    ...{ level: 'warn', amount: 16_000, by: 'city', isOfTeam: false },
    about: { amount: 17_204, currency: 'EUR', rate: '1.0752', day: '2026-12-30', source: 'ecb' },
  },
  ...{ train: null, flights: [SHORT], ask: null },
  meals: {
    level: 'warn',
    breakfast: counted(1_000),
    lunch: counted(2_000),
    dinner: counted(3_500),
    day: counted(8_000),
  },
}
const { night: __, ...newYork } = NEW_YORK
const TO_NEW_YORK: Trip = {
  ...TO_LISBON,
  place: { ...newYork, distanceKm: 6_218 },
  night: { level: 'warn', amount: 32_000, by: 'city', isOfTeam: false, about: null },
  flights: [LONG],
}
const ELSEWHERE: Trip = {
  ...TO_LISBON,
  place: null,
  night: { level: 'warn', amount: 18_000, by: 'everywhere', isOfTeam: false, about: null },
  flights: [SHORT, LONG],
}

type Answers = Parameters<typeof mockApi>[0]
type Setting = { sheet?: Partial<PolicySheet>; own?: FoundPlaces; trip?: Trip; roles?: Role[]; answers?: Answers }

/** Opens the page. `asked` holds what was asked about trips and places, as their queries. */
function open(address = '/policy', { sheet, own = OWN, trip, roles = ['employee'], answers }: Setting = {}) {
  const asked: string[] = []
  const queryOf = (request: Request) => {
    const query = new URL(request.url).searchParams
    asked.push(query.toString())
    return query
  }
  mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: id('c03'), name: 'Luc', email: 'luc@acme.test', locale: 'en' },
        ...{ method: 'password', next: null, ssoCompanyId: null },
      }),
    'GET /api/companies': () => json({ companies: [{ id: id('a99'), name: 'Acme', roles, ssoRequired: false }] }),
    'GET /api/companies/current': () => json({ country: 'CH', currency: 'CHF', timeZone: 'Europe/Zurich' }),
    'GET /api/policy': () => json({ ...SHEET, ...sheet }),
    'GET /api/places': (_body, request) => {
      const text = queryOf(request).get('q')?.toLowerCase()
      if (text === undefined) return json(own)
      const all = [LISBON, NEW_YORK, PORTO, PORTUGAL]
      const places = all.filter(({ city, countryName }) => (city ?? countryName).toLowerCase().startsWith(text))
      // In German and in French it has another name.
      return json({ ...own, places: text === 'lissabon' ? [LISBON] : places })
    },
    'GET /api/policy/trip': (_body, request) => {
      const city = queryOf(request).get('city')
      return json(trip ?? (city === '2' ? TO_LISBON : city === '3' ? TO_NEW_YORK : ELSEWHERE))
    },
    ...answers,
  })
  return { ...renderApp(address), user: userEvent.setup(), asked }
}

const search = () => screen.findByRole('combobox', { name: 'Where are you going?' })
const slipFor = (place: string) => screen.findByRole('article', { name: `Your slip for ${place}` })
/** What a line of the page says, with plain spaces. */
const textOf = (element: HTMLElement | null) => (element?.textContent ?? '').replaceAll(/\s+/g, ' ').trim()
const sectionOf = (title: string) => screen.getByRole('heading', { level: 2, name: title }).closest('section')

test('the page shows the places of the company as keys, and every rule without a search', async () => {
  open()
  const keys = within(await screen.findByRole('list', { name: 'Hotel nights, up to' })).getAllByRole('button')
  expect(keys.map(textOf)).toEqual(['Lisbon CHF 160', 'New York CHF 320', 'Everywhere else CHF 180'])
  expect(document.title).toBe('Expense policy – Reimbear')

  const rows = within(screen.getByRole('table', { name: 'Meals, up to' })).getAllByRole('row')
  const cellsOf = (row: HTMLElement) =>
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.lastChild?.textContent)
  expect(textOf(rows[1] ? within(rows[1]).getByRole('rowheader') : null)).toBe('Switzerland and everywhere else')
  expect(rows.slice(1).map(cellsOf)).toEqual([
    ['20', '30', '45', '80'],
    // Portugal has no amount for a day, so the one for everywhere counts there.
    ['10', '20', '35', '80'],
  ])
  expect(textOf(sectionOf('Flights and trains'))).toContain('Up to 3’500 km, and all of Europe')
  expect(textOf(sectionOf('Flights and trains'))).toContain('More than 3’500 km from Geneva')
  const others = textOf(sectionOf('Other things'))
  expect(others).toContain('up to CHF 50 an expense')
  expect(others).toContain('An expense above this cannot be sent. Ask Mia Keller, your manager, or Anna Rossi.')
  expect(others).toContain('up to CHF 1’000 a year')
  expect(textOf(sectionOf('Every expense'))).toContain('Without a receipt, or later, you will be asked why.')
  expect(textOf(sectionOf('Never paid back'))).toContain('FinesThe minibar')
  expect(textOf(sectionOf('Acme, in its own words'))).toContain('Take the train.')
  expect(screen.getByText('Last changed on 1 December 2026.')).toBeVisible()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a name in any language leads to the slip, and Enter does not wait to be pressed again', async () => {
  const { user, location } = open()
  await user.type(await search(), 'Lissabon{Enter}')
  const slip = await slipFor('Lisbon')
  expect(location()).toBe('/policy?city=2')
  await waitFor(() => expect(within(slip).getByRole('heading', { level: 2 })).toHaveFocus())
  const text = textOf(slip)
  expect(text).toContain('Portugal, 1’501 km from Geneva')
  expect(text).toContain('up to CHF 160 a night, about EUR 172')
  expect(text).toContain('Economybook 7 days before you leave')
  expect(text).toContain('up to CHF 80 a day')
  expect(screen.getByText('EUR 172 is at the rate of the European Central Bank of 30 December 2026.')).toBeVisible()
  expect(screen.getByText('Above these amounts you can still send the expense. You will be asked why.')).toBeVisible()
  // Nobody asks for the departure of a short flight, and the field is ready for another place.
  expect(screen.queryByLabelText('When do you leave?')).toBeNull()
  expect(await search()).toHaveValue('Lisbon')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('the search proposes places with what a night may cost, for the mouse and for the keyboard', async () => {
  const { user, location } = open()
  const field = await search()
  await user.type(field, 'por')
  const options = await screen.findAllByRole('option')
  expect(options.map(textOf)).toEqual(['PortoPortugal CHF 180 a night', 'PortugalThe whole country CHF 180 a night'])
  expect(screen.getByText('2 places')).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.keyboard('{ArrowUp}')
  expect(field).toHaveAttribute('aria-activedescendant', options[1]?.id)
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('option')).toBeNull()
  await user.type(field, 't')
  await user.click((await screen.findAllByRole('option', { name: /whole country/ }))[0] as HTMLElement)
  expect(location()).toBe('/policy?country=PT')
})

test('a place that nobody knows gets the amount for everywhere else', async () => {
  const { user, location } = open()
  await user.type(await search(), 'Atlantis')
  expect(await screen.findByText('Atlantis is not in the list. This counts instead:')).toBeVisible()
  await user.keyboard('{Enter}')
  const slip = textOf(await slipFor('Everywhere else'))
  expect(location()).toBe('/policy?elsewhere=1')
  expect(slip).toContain('Every place that is not in the list')
  expect(slip).toContain('Short flight')
  expect(slip).toContain('Long flight')
})

test('for a long flight, the day to book by follows the departure, which is not sent anywhere', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T10:00:00Z') })
  try {
    const { asked } = open('/policy?city=3')
    const slip = await slipFor('New York')
    // The slip that the page opens with takes no focus.
    expect(within(slip).getByRole('heading', { level: 2 })).not.toHaveFocus()
    const leave = screen.getByLabelText('When do you leave?')
    fireEvent.change(leave, { target: { value: '2027-02-15' } })
    expect(textOf(slip)).toContain('Book by 16 January 2027')
    // 30 days before 30 January is today, which is in time.
    fireEvent.change(leave, { target: { value: '2027-01-30' } })
    expect(textOf(slip)).toContain('Book by 31 December 2026')
    fireEvent.change(leave, { target: { value: '2027-01-29' } })
    expect(textOf(slip)).toContain('Book today The 30 days began on 30 December 2026. You can still send the ticket.')
    for (const past of ['2026-12-30', '0002-02-15']) {
      fireEvent.change(leave, { target: { value: past } })
      expect(textOf(slip)).not.toContain('Book ')
    }
    expect(asked.join()).not.toContain('2027')
  } finally {
    vi.useRealTimers()
  }
})

test('the address brings the slip, a key changes it, and “back” brings the first one again', async () => {
  const { user, location, router } = open('/policy?city=2')
  await slipFor('Lisbon')
  expect(screen.getByRole('button', { name: /^Lisbon/, pressed: true })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^New York/ }))
  await slipFor('New York')
  expect(location()).toBe('/policy?city=3')
  await router.navigate(-1)
  await slipFor('Lisbon')
  await user.click(screen.getByRole('button', { name: 'Clear the place' }))
  expect(location()).toBe('/policy')
  expect(await search()).toHaveFocus()
  expect(screen.queryByRole('article')).toBeNull()
})

test('a text that was typed and not chosen goes when a key or “back” changes the slip', async () => {
  const { user, location, router } = open()
  const field = await search()
  await user.type(field, 'Lis{Escape}')
  await user.click(screen.getByRole('button', { name: /^New York/ }))
  await slipFor('New York')
  expect(field).toHaveValue('New York')
  await user.type(field, '{Enter}')
  expect(location()).toBe('/policy?city=3')

  // The key of the slip that is already out means the same.
  await user.clear(field)
  await user.type(field, 'Lis{Escape}')
  await user.click(screen.getByRole('button', { name: /^New York/ }))
  expect(field).toHaveValue('New York')

  await user.clear(field)
  await user.type(field, 'Lis')
  await user.click(document.body)
  await router.navigate(-1)
  await waitFor(() => expect(screen.queryByRole('article')).toBeNull())
  expect(field).toHaveValue('')
})

test('an address with a place that there is not says so, and the search goes on', async () => {
  const { user } = open('/policy?city=99', {
    answers: {
      'GET /api/policy/trip': (_body, request) =>
        new URL(request.url).searchParams.get('city') === '99' ? json({ code: 'UNKNOWN_PLACE' }, 422) : json(TO_LISBON),
    },
  })
  expect(await screen.findByText('We do not know this place. Choose another one.')).toHaveRole('alert')
  await user.click(screen.getByRole('button', { name: /^Lisbon/ }))
  expect(await slipFor('Lisbon')).toBeVisible()
})

test('a slip that does not come can be asked for again', async () => {
  let isDown = true
  const { user } = open('/policy?city=2', {
    answers: { 'GET /api/policy/trip': () => (isDown ? json({ code: 'RATE_LIMITED' }, 429) : json(TO_LISBON)) },
  })
  expect(await screen.findByText(/^There were too many attempts\./)).toBeVisible()
  isDown = false
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await slipFor('Lisbon')).toBeVisible()
})

test('Enter waits for the answer about the whole text, and takes nothing of the text before', async () => {
  const late = held(() => json({ ...OWN, places: [NEW_YORK] }))
  const { user, location } = open('/policy', {
    answers: {
      'GET /api/places': (_body, request) => {
        const text = new URL(request.url).searchParams.get('q')
        if (text === null) return json(OWN)
        return text === 'n' ? json({ ...OWN, places: [PORTO] }) : late.answer()
      },
    },
  })
  const field = await search()
  await user.type(field, 'n')
  await screen.findByRole('option', { name: /Porto/ })
  await user.type(field, 'ew{Enter}')
  expect(location()).toBe('/policy')
  late.release()
  await slipFor('New York')
  expect(location()).toBe('/policy?city=3')
})

test('what the team has is on the slip, which says so', async () => {
  const night = { level: 'warn', amount: 38_000, by: 'city', isOfTeam: true, about: null } as const
  const { unmount } = open('/policy?city=3', { trip: { ...TO_NEW_YORK, team: 'Management', night } })
  expect(textOf(await slipFor('New York'))).toContain('With the amounts of your team, Management')
  unmount()
  const flights = [{ ...LONG, travelClass: 'business' as const, isOfTeam: true }]
  const exceptions = [
    {
      ...{ id: id('f01'), teamId: id('f02'), subject: 'long-flight' as const, travelClass: 'business' as const },
      ...{ country: null, city: null, cityId: null, categoryId: null, unit: null, amount: null },
    },
  ]
  const team = { id: id('f02'), name: 'Management', exceptions }
  open('/policy?city=3', { trip: { ...TO_NEW_YORK, team: 'Management', flights }, sheet: { team } })
  expect(textOf(await slipFor('New York'))).toContain('With the travel class of your team, Management')
  expect(textOf(sectionOf('Flights and trains'))).toContain('Business, for Management')
})

test('above the amounts, the page promises only what the company allows', async () => {
  const ask = { manager: 'Mia Keller', administrators: ['Anna Rossi'] }
  const { night, meals } = TO_LISBON
  if (!night || !meals) throw new Error('The slip has both')
  const trip: Trip = { ...TO_LISBON, ask, night: { ...night, level: 'block' }, meals: { ...meals, level: 'inform' } }
  open('/policy?city=2', { trip })
  await slipFor('Lisbon')
  expect(
    screen.getByText('A hotel night above the amount cannot be sent. Ask Mia Keller, your manager, or Anna Rossi.'),
  ).toBeVisible()
  expect(screen.getByText(/^The amounts for meals are for you to know\./)).toBeVisible()
  expect(screen.queryByText(/No hotel is free below the limit/)).toBeNull()
  expect(screen.queryByText(/can still send the expense/)).toBeNull()
})

test('what is off is not there', async () => {
  const rules = { ...NO_RULES, train: { level: 'inform' as const, travelClass: 'first' as const } }
  open('/policy', {
    sheet: { rules, ask: null, changedOn: null, from: null },
    own: { currency: 'CHF', places: [], elsewhere: null },
  })
  await search()
  const titles = screen.getAllByRole('heading', { level: 2 }).map(textOf)
  expect(titles).toEqual(['Flights and trains'])
  expect(textOf(sectionOf('Flights and trains'))).toBe('Flights and trainsTrainFirst class')
  expect(screen.queryByText('Hotel nights, up to')).toBeNull()
  expect(screen.queryByText(/Taxes and tip/)).toBeNull()
})

test('large amounts and miles are written as the company has them', async () => {
  const meals = {
    level: 'warn' as const,
    amounts: [{ country: null, breakfast: 7_500_000, lunch: null, dinner: null, day: 250_000_000 }],
  }
  open('/policy', {
    sheet: { currency: 'IDR', distanceUnit: 'mile', rules: { ...SHEET.rules, meals, city: null }, from: null },
    answers: { 'GET /api/companies/current': () => json({ country: 'ID', currency: 'IDR', timeZone: 'Asia/Jakarta' }) },
  })
  const table = await screen.findByRole('table', { name: 'Meals, up to' })
  expect(within(table).getAllByRole('columnheader').map(textOf)).toEqual(['Country', 'Breakfast', 'Whole day'])
  expect(textOf(table)).toContain('75,000')
  expect(textOf(table)).toContain('2,500,000')
  expect(textOf(sectionOf('Flights and trains'))).toContain('Up to 2,175 mi')
  expect(textOf(sectionOf('Flights and trains'))).toContain('More than 2,175 mi in a straight line')
  expect(textOf(sectionOf('Flights and trains'))).not.toContain('Europe')
})

test.each<[Role, boolean]>([
  ['employee', false],
  ['admin', true],
])('without a policy the page says so, and the role %s can write one: %s', async (role, canWrite) => {
  const rules = { ...NO_RULES, receipt: { level: 'warn' as const, above: 0 }, delay: SHEET.rules.delay }
  open('/policy', { roles: [role], sheet: { isSet: false, rules, categories: [], changedOn: null, ask: null } })
  expect(await screen.findByRole('heading', { level: 2, name: 'No expense policy yet' })).toBeVisible()
  expect(screen.getByText(/^Acme has not written its policy yet/)).toBeVisible()
  const link = screen.queryByRole('link', { name: 'Write the policy' })
  if (canWrite) expect(link).toHaveAttribute('href', '/settings/rules')
  else expect(link).toBeNull()
  expect(screen.queryByRole('combobox', { name: 'Where are you going?' })).toBeNull()
  // These two are in force all the same.
  expect(textOf(sectionOf('Every expense'))).toContain('Receiptalways')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('the page is in the language of the person, whose names of places the server gives', async () => {
  const { asked } = open('/policy?city=2', {
    answers: {
      'GET /api/session': () =>
        json({
          user: { id: id('c03'), name: 'Luc', email: 'luc@acme.test', locale: 'de' },
          ...{ method: 'password', next: null, ssoCompanyId: null },
        }),
    },
  })
  try {
    expect(await screen.findByRole('heading', { level: 1, name: 'Spesenrichtlinie' })).toBeVisible()
    await waitFor(() => expect(asked).toContain('city=2&language=de'))
    expect(await screen.findByText(/Sie werden nach dem Grund gefragt\.$/, { selector: 'p' })).toBeVisible()
    expect(textOf(sectionOf('Jede Ausgabe'))).toContain('innert 90 Tagen')
    expect(textOf(sectionOf('Flüge und Züge'))).toContain('buchen 7 Tage vor der Abreise')
  } finally {
    await i18n.changeLanguage('en')
  }
})

test.each(['/', '/expenses/new'])(
  '%s has one quiet line that leads to the policy, if there is one',
  async (address) => {
    const answers = {
      'GET /api/accounting-settings': () => json({ country: 'CH', currency: 'CHF', timeZone: 'Europe/Zurich' }),
    }
    const { user, location, unmount } = open(address, { answers })
    await user.click(await screen.findByRole('link', { name: 'See what a hotel, a flight or a dinner may cost' }))
    expect(location()).toBe('/policy')
    unmount()
    open(address, { answers, sheet: { isSet: false } })
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.queryByRole('link', { name: 'See what a hotel, a flight or a dinner may cost' })).toBeNull()
  },
)
