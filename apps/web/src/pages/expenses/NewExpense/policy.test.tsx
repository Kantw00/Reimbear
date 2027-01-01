import type { Level } from '@reimbear/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ACME_POLICY, GENEVA, judgedBy, NEW_YORK, policyWith, ZURICH } from '../../../../test/acme-policy.ts'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import { applyLanguage } from '../../../i18n/index.ts'
import { acme, idOf, signInTo } from '../configure/fakeCompany.ts'
import type { PolicySheet } from '../Policy/policyRoutes.ts'
import type { Changes, Expense } from './form.ts'

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-28T10:00:00Z') }))
afterEach(() => void vi.useRealTimers())

const ID = idOf(70)
const REPORT = idOf(71)
const SENT = idOf(72)
const [MEALS, HOTELS, TAXI, TRAVEL, OFFICE] = [idOf(81), idOf(82), idOf(83), idOf(84), idOf(85)]
const KINDS = new Map([
  [MEALS, 'meal'],
  [HOTELS, 'hotel'],
  [TAXI, 'taxi'],
  [TRAVEL, 'train'],
  [OFFICE, 'office'],
])
const NAMES = ['Meals', 'Hotels', 'Taxi', 'Flights and trains', 'Office supplies']

const HOTEL: Expense = {
  ...{ id: ID, version: 1, kind: 'purchase', reportId: null, spentOn: '2026-12-04', datePrinted: null },
  ...{ merchant: 'Hotel Seeblick', merchantLatin: null, note: null, categoryId: HOTELS, projectId: null },
  ...{ tip: null, rate: null, rateSource: 'same', rateDay: null, receiptId: null, confirmedFields: [] },
  ...{ attendees: [], trip: null, wasSent: false, missing: [], findings: [], taxes: [] },
  ...{ country: 'CH', currency: 'CHF', currencyDigits: 2, amount: 25_800, companyAmount: 25_800 },
  lines: [{ vatRate: 810, gross: 25_800, vat: 1_933 }],
  ...WITHOUT_POLICY,
}
const ONE_NIGHT = { city: 'Zurich', cityId: ZURICH, nights: 1 } as const
const DINNER: Expense = {
  ...{ ...HOTEL, merchant: 'Trattoria Riccio', spentOn: '2026-12-09', amount: 4_300, companyAmount: 4_300 },
  ...{ lines: [{ vatRate: 810, gross: 4_300, vat: 322 }], categoryId: MEALS },
  ...{ meal: 'dinner', people: 1, attendees: ['Luc Morel'] },
}
const FLIGHT: Expense = {
  ...{ ...HOTEL, merchant: 'Nordair', spentOn: '2026-12-20', categoryId: TRAVEL },
  ...{ travelsBy: 'flight', fromCity: 'Geneva', fromCityId: GENEVA, toCity: 'New York', toCityId: NEW_YORK },
  ...{ departsOn: '2027-01-05', bookedOn: '2026-12-20' },
}
const earlier = (id: number, name: string, meal: 'breakfast' | 'lunch', companyAmount: number) => ({
  ...{ id: idOf(id), name, meal, companyAmount, subject: 'meal' as const, category: MEALS, spentOn: '2026-12-09' },
  ...{ people: 1, nights: null, city: null, cityId: null, country: 'CH' },
})
const THAT_DAY = [earlier(91, 'Café Central', 'breakfast', 1_700), earlier(92, 'Kantine West', 'lunch', 2_900)]

const taxiUpTo = (amount: number, level: Level) =>
  policyWith({ limits: [{ categoryId: TAXI, unit: 'expense', amount, level }] })

type Options = {
  sheet?: PolicySheet
  before?: Parameters<typeof judgedBy>[3]
  answers?: Parameters<typeof signInTo>[2]
  /** What the server says besides, where the judging of these tests does not go so far. */
  more?: (expense: Expense) => Partial<Expense>
}

/** Opens an expense of Luc, which the server judges anew with each change, as the real one does. */
async function open(
  stored: Expense,
  { sheet = ACME_POLICY, before = [], answers = {}, more = () => ({}) }: Options = {},
) {
  const company = acme()
  const judged = (expense: Expense): Expense => {
    const kind = KINDS.get(expense.categoryId ?? '') ?? null
    const policy = sheet.isSet ? judgedBy(sheet, expense, kind, before) : null
    const findings = [
      ...(policy?.amounts ?? []).flatMap(({ above, level }) =>
        above && level !== 'inform' ? [{ kind: 'policy-amount', level }] : [],
      ),
      ...(policy?.booking?.late && policy.booking.level === 'warn' ? [{ kind: 'policy-booking', level: 'warn' }] : []),
    ].map((found) => ({ ...found, otherExpenseId: null, explanation: null })) as Expense['findings']
    const missing = (policy?.amounts ?? []).flatMap((each) => (each.level === 'block' ? each.missing : []))
    const isStopped = findings.some(({ level }) => level === 'block')
    const answer = { ...expense, policy, findings, missing, ask: isStopped ? sheet.ask : null }
    return { ...answer, ...more(answer) }
  }
  let expense = judged(stored)
  const { sent } = signInTo(company, ['employee'], {
    'GET /api/categories': () =>
      json({
        categories: [...KINDS].map(([id, kind], index) => ({
          ...{ id, kind, name: NAMES[index], needsAttendees: false, position: index, archived: false },
        })),
      }),
    'GET /api/policy': () => json(sheet),
    'GET /api/expenses': () => json({ expenses: [], next: null }),
    'GET /api/reports': () => json({ reports: [{ id: REPORT, title: 'Zurich fair', single: false }], next: null }),
    'GET /api/people/me': () => json({ manager: null, substitute: null, readingSeen: true }),
    'GET /api/places': (_body, { url }) => json({ currency: 'CHF', elsewhere: 18_000, places: placesFor(url) }),
    [`GET /api/expenses/${ID}`]: () => json(expense),
    [`PATCH /api/expenses/${ID}`]: (body) => {
      const { version, ...changes } = body as Changes & { version: number }
      const companyAmount = changes.amount === undefined ? expense.companyAmount : changes.amount
      expense = judged({ ...expense, ...changes, companyAmount, version: version + 1 } as Expense)
      return json({ ...expense, dropped: null })
    },
    'POST /api/expenses/submit': () =>
      expense.missing.length > 0
        ? json({ results: [{ id: ID, reportId: null, code: 'EXPENSES_INCOMPLETE', missing: expense.missing }] })
        : json({ results: [{ id: ID, reportId: SENT, code: null }] }),
    [`GET /api/reports/${SENT}`]: () =>
      json({ id: SENT, title: '', single: true, state: 'submitted', waitingFor: ['Mia Keller'], steps: [] }),
    ...answers,
  })
  const app = renderApp(`/expenses/${ID}`)
  await screen.findByLabelText('Merchant')
  // What the company asks comes a moment after the expense.
  await act(() => vi.advanceTimersByTimeAsync(50))
  const bodies = (method: string) => sent().flatMap((call) => (call.key.startsWith(method) ? [call.body] : []))
  return {
    ...app,
    user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }),
    saves: () => bodies('PATCH'),
    submissions: () => bodies('POST /api/expenses/submit'),
  }
}

function placesFor(url: string) {
  const asked = new URL(url).searchParams.get('q')?.toLowerCase() ?? ''
  const geneva = {
    country: 'CH',
    countryName: 'Switzerland',
    city: 'Geneva',
    cityId: GENEVA,
    region: null,
    night: null,
  }
  const country = { ...geneva, city: null, cityId: null, countryName: 'Georgia', country: 'GE' }
  return 'genf'.startsWith(asked) || 'geneva'.startsWith(asked) ? [geneva, country] : []
}

const pause = () => act(() => vi.advanceTimersByTimeAsync(900))
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const button = (name: string) => screen.getByRole('button', { name })
const slip = () => screen.getByRole('region', { name: 'The limit and this expense' })
const noSlip = () => expect(screen.queryByRole('region', { name: 'The limit and this expense' })).toBeNull()
const rowsOf = (section: HTMLElement) =>
  within(section)
    .getAllByRole('row')
    .map(({ textContent }) => textContent)
const said = (text: string | RegExp) =>
  screen.getByText((_, element) => {
    const words = element?.textContent?.replaceAll('\u00a0', ' ') ?? ''
    return element?.tagName === 'P' && (typeof text === 'string' ? words === text : text.test(words))
  })

describe('without a policy', () => {
  test.each([HOTELS, MEALS, TRAVEL, OFFICE])('no field is added for any category', async (categoryId) => {
    const { container } = await open({ ...HOTEL, categoryId }, { sheet: { ...ACME_POLICY, isSet: false } })
    for (const name of ['City', 'Nights', 'From', 'To', 'Departure', 'Booked on']) {
      expect(screen.queryByLabelText(name)).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('group', { name: 'Meal' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Who was at the table' })).not.toBeInTheDocument()
    expect(container.querySelector('[data-beside]')).toBeNull()
  })

  test('what is filled in already is seen all the same', async () => {
    await open({ ...HOTEL, ...ONE_NIGHT }, { sheet: { ...ACME_POLICY, isSet: false } })
    expect(field('City')).toHaveValue('Zurich')
    expect(field('Nights')).toHaveValue('1')
  })
})

describe('a hotel', () => {
  test('within the limit has one quiet line under the amount', async () => {
    await open({ ...HOTEL, ...ONE_NIGHT, amount: 20_500, companyAmount: 20_500 })
    expect(said('The policy says up to CHF 220 a night in Zurich.')).toBeInTheDocument()
    noSlip()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('for several nights says what they come to', async () => {
    await open({ ...HOTEL, ...ONE_NIGHT, nights: 2 })
    expect(said('The policy says up to CHF 220 a night in Zurich. That is CHF 440 for 2 nights.')).toBeInTheDocument()
  })

  test('above the limit shows the sum, and the reason goes with the expense', async () => {
    const { user, submissions } = await open({ ...HOTEL, ...ONE_NIGHT })
    const paper = slip()
    expect(within(paper).getByRole('heading', { level: 2 })).toHaveTextContent(/^CHF\s38 above the limit$/)
    expect(rowsOf(paper)).toEqual(['Paid for 1 night 258.00', 'Limit for a night in Zurich220.00'])
    // The slip says it all: neither a line nor a finding says it again.
    expect(screen.queryByText(/The policy says/)).not.toBeInTheDocument()
    expect(screen.queryByText('To check')).not.toBeInTheDocument()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

    const reason = within(paper).getByLabelText(/^Why did it cost more\?/)
    expect(reason).toHaveAccessibleDescription('Mia Keller reads it with the expense.')
    await user.type(reason, 'Trade fair week.')
    await user.click(button('Send'))
    expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
    expect(submissions()[0]).toMatchObject({
      explanations: [{ expenseId: ID, kind: 'policy-amount', text: 'Trade fair week.' }],
    })
  })

  test('can be sent without a reason', async () => {
    const { user, submissions } = await open({ ...HOTEL, ...ONE_NIGHT })
    await user.click(button('Send'))
    expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
    expect(submissions()[0]).toMatchObject({ explanations: [] })
  })

  test('asks for the city, then for the nights, and is above nothing before', async () => {
    const { user, saves } = await open(HOTEL)
    expect(said('Which city? Then you see the limit.')).toBeInTheDocument()
    noSlip()

    await user.type(field('City'), 'genf')
    await act(() => vi.advanceTimersByTimeAsync(300))
    // A whole country is no city.
    expect(within(await screen.findByRole('listbox', { name: 'Cities' })).getAllByRole('option')).toHaveLength(1)
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
    await user.keyboard('{ArrowDown}{Enter}')
    expect(field('City')).toHaveValue('Geneva')
    await pause()
    expect(saves().at(-1)).toMatchObject({ city: 'Geneva', cityId: GENEVA })
    await waitFor(() => expect(said('How many nights? Then you see the limit.')).toBeInTheDocument())

    await user.type(field('Nights'), '1')
    await pause()
    await waitFor(() => expect(within(slip()).getByRole('heading')).toHaveTextContent(/^CHF\s78 above the limit$/))
    expect(screen.getAllByRole('status').map(({ textContent }) => textContent)).toContain(
      'CHF\u00a078 above the limit. You can say why.',
    )
  })

  test('in a city that no list knows keeps the name as it was typed', async () => {
    const { user, saves } = await open({ ...HOTEL, nights: 1 })
    await user.type(field('City'), 'Hinterdorf')
    await pause()
    expect(screen.getAllByText('No city in the list is called so. It stays as you type it.')).toHaveLength(2)
    // Enter belongs to the list, and sends nothing.
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('heading', { name: 'Expense sent' })).not.toBeInTheDocument()
    expect(saves().at(-1)).toMatchObject({ city: 'Hinterdorf', cityId: null })
    await waitFor(() => expect(within(slip()).getByText('for a night in Hinterdorf')).toBeInTheDocument())
  })

  test('with something that is no number of nights is not sent, and says why', async () => {
    const { user, saves, submissions } = await open({ ...HOTEL, ...ONE_NIGHT })
    await user.clear(field('Nights'))
    await user.type(field('Nights'), '1.5')
    expect(field('Nights')).not.toHaveAccessibleDescription(/whole number/)
    await user.tab()
    expect(field('Nights')).toHaveAccessibleDescription(/whole number, from 1 to 366/)
    await pause()
    expect(await screen.findByText(/^(Saved, except for|Not saved yet): Nights\./)).toBeInTheDocument()
    await user.click(button('Send'))
    await waitFor(() => expect(field('Nights')).toHaveFocus())
    expect(submissions()).toEqual([])
    // What the server has stays there until there is another number.
    expect(saves()).toEqual([])
  })
})

test('a limit that is passed just before "Send" is pressed is seen first, and the reason asked for', async () => {
  const { user, submissions } = await open({ ...HOTEL, ...ONE_NIGHT, amount: 20_500, companyAmount: 20_500 })
  await user.clear(field('Amount'))
  await user.type(field('Amount'), '258')
  await user.click(button('Send'))
  const reason = await screen.findByLabelText(/^Why did it cost more\?/)
  await waitFor(() => expect(reason).toHaveFocus())
  expect(submissions()).toEqual([])
  // Nobody has to give one.
  await user.click(button('Send'))
  expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
})

describe('a meal', () => {
  test('adds up the day for whoever ate, with the meals before it', async () => {
    await open(DINNER, { before: THAT_DAY })
    expect(screen.getByRole('radio', { name: 'Dinner' })).toBeChecked()
    expect(within(screen.getByRole('group', { name: 'Who was at the table' })).getByText('Luc Morel')).toBeVisible()
    expect(said('The policy says up to CHF 45 for dinner.')).toBeInTheDocument()
    const paper = slip()
    expect(within(paper).getByRole('heading')).toHaveTextContent(/^CHF\s9 above the limit for a day$/)
    expect(within(paper).getByText('Your meals on 9 December 2026')).toBeInTheDocument()
    expect(rowsOf(paper)).toEqual([
      ...['Breakfast 17.00', 'Lunch 29.00', 'This dinner 43.00'],
      ...['The whole day89.00', 'Limit for a day80.00'],
    ])
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('with guests counts everybody at the table', async () => {
    const { user, saves } = await open({ ...DINNER, amount: 27_000, companyAmount: 27_000 })
    const name = screen.getByLabelText('Add a person')
    await user.type(name, 'Nina Berg, Nordwind{Enter}Paul Roth, Nordwind{Enter}')
    await pause()
    expect(saves().at(-1)).toMatchObject({ people: 3 })
    await waitFor(() => expect(within(slip()).getByText('for 3 people')).toBeInTheDocument())
    expect(within(slip()).getByRole('heading')).toHaveTextContent(/^CHF\s30 above the limit$/)
  })

  test('starts with the person at the table, and asks which meal it was', async () => {
    const { user, saves } = await open({ ...HOTEL, ...ONE_NIGHT })
    await user.selectOptions(field('Category'), 'Meals')
    // What was said of the hotel goes with it.
    expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
    await pause()
    expect(saves().at(-1)).toMatchObject({
      ...{ attendees: ['Ada'], people: 1, city: null, cityId: null, nights: null },
    })
    await waitFor(() => expect(said('Which meal was it? Then you see the limit.')).toBeInTheDocument())
    await user.click(screen.getByRole('radio', { name: 'Lunch' }))
    await pause()
    await waitFor(() => expect(rowsOf(slip())).toContain('Limit for lunch30.00'))
  })
})

test('a policy that answers late still puts the person at the table, and a guest makes two', async () => {
  const late = () =>
    new Promise<Response>((resolve) => {
      setTimeout(() => resolve(json(ACME_POLICY)), 400)
    })
  const dinner = { ...HOTEL, amount: 15_000, companyAmount: 15_000, lines: [] }
  const { user, saves } = await open(dinner, { answers: { 'GET /api/policy': late } })
  await user.selectOptions(field('Category'), 'Meals')
  await act(() => vi.advanceTimersByTimeAsync(400))
  await user.click(await screen.findByRole('radio', { name: 'Dinner' }))
  await user.type(field('Add a person'), 'Nina Berg, Nordwind{Enter}')
  await pause()
  expect(saves().at(-1)).toMatchObject({ attendees: ['Ada', 'Nina Berg, Nordwind'], people: 2 })
  await waitFor(() => expect(said(/That is CHF 160 for the 2 of you\.$/)).toBeInTheDocument())
  noSlip()
})

describe('a flight', () => {
  test('that was booked late is good to know, without a colour and without a question', async () => {
    await open(FLIGHT)
    expect(field('From')).toHaveValue('Geneva')
    expect(
      said(
        'Good to know for the next trip. Book a long flight 30 days before you leave. This one was booked 16 days before. You can send it as it is.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('To check')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^Why/)).not.toBeInTheDocument()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('is asked for the day of the booking before it is late, and keeps the answer', async () => {
    const { user, saves } = await open({ ...FLIGHT, bookedOn: null })
    expect(said('When was it booked? The receipt only says when it was paid.')).toBeInTheDocument()
    await user.type(field('Booked on'), '2026-11-01')
    await pause()
    expect(saves().at(-1)).toEqual({ version: 1, bookedOn: '2026-11-01' })
    await waitFor(() =>
      expect(
        said('Booked 65 days before departure. The policy asks for 30 days on a long flight.'),
      ).toBeInTheDocument(),
    )
  })

  test('where the rule warns asks why, and the answer goes along', async () => {
    const warns = { level: 'warn', days: 30, travelClass: null } as const
    const { user, submissions } = await open(FLIGHT, { sheet: policyWith({ longFlight: warns }) })
    const paper = screen.getByRole('region', { name: 'The booking and the policy' })
    expect(within(paper).getByRole('heading')).toHaveTextContent('Booked 16 days before departure')
    expect(rowsOf(paper)).toContain('Last day in time6 Dec 2026')
    await user.type(within(paper).getByLabelText(/^Why was it booked late\?/), 'The customer moved the day.')
    await user.click(button('Send'))
    await screen.findByRole('heading', { name: 'Expense sent' })
    expect(submissions()[0]).toMatchObject({
      explanations: [{ kind: 'policy-booking', text: 'The customer moved the day.' }],
    })
  })

  test('or a train: only the first is asked where it goes', async () => {
    const { user, saves } = await open({ ...HOTEL, categoryId: TRAVEL })
    expect(said(/^Was it a flight or a train\?/)).toBeInTheDocument()
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Flight' }))
    expect(field('From')).toBeInTheDocument()
    expect(field('Departure')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Train' }))
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument()
    await pause()
    expect(saves().at(-1)).toMatchObject({ travelsBy: 'train' })
  })
})

describe('a rule that blocks', () => {
  test('says that it cannot be sent, why, and who can help', async () => {
    await open({ ...HOTEL, categoryId: TAXI, amount: 7_200, companyAmount: 7_200 }, { sheet: taxiUpTo(5_000, 'block') })
    const paper = slip()
    expect(within(paper).getByRole('heading')).toHaveTextContent(/^CHF\s22 above the limit$/)
    expect(paper).toHaveTextContent('It cannot be sent above this limit.')
    expect(
      within(paper)
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent),
    ).toEqual([...['Mia Keller your manager', 'Anna Rossi administrator']])
    expect(within(paper).queryByRole('textbox')).not.toBeInTheDocument()
    expect(button('Send')).toBeDisabled()
    expect(button('Send')).toHaveAccessibleDescription(/^Above this limit the expense cannot be sent\./)
    expect(button('Save for later')).toBeEnabled()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('has to know its facts: each is asked for at its field, and then the expense goes', async () => {
    const sheet = policyWith({ hotels: { level: 'block' } }, { nights: { elsewhere: 18_000, places: 1 } })
    const { user } = await open({ ...HOTEL, amount: 15_000, companyAmount: 15_000 }, { sheet })
    await user.click(button('Send'))
    await waitFor(() => expect(field('City')).toHaveFocus())
    expect(field('City')).toHaveAccessibleDescription(/^Which city\?/)
    expect(field('Nights')).toHaveAccessibleDescription(/^How many nights\?/)
    await user.type(field('City'), 'Bern')
    await user.type(field('Nights'), '1')
    expect(field('Nights')).not.toHaveAccessibleDescription()
    await user.click(button('Send'))
    expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  })

  test('and counts the people asks for them where they are named', async () => {
    const sheet = policyWith({ guests: { level: 'block', amount: 8_000 } })
    const { user } = await open({ ...DINNER, attendees: [], people: null }, { sheet })
    await user.click(button('Send'))
    await waitFor(() => expect(field('Add a person')).toHaveFocus())
    expect(field('Add a person')).toHaveAccessibleDescription(/^Who was there\?/)
  })
})

describe('a category that was changed', () => {
  test('is not held to what was said of the one before, also while nothing can be saved', async () => {
    const { user } = await open(
      { ...HOTEL, categoryId: TAXI, amount: 7_200, companyAmount: 7_200 },
      {
        sheet: taxiUpTo(5_000, 'block'),
        answers: { [`PATCH /api/expenses/${ID}`]: () => json({ code: 'SERVER_ERROR' }, 500) },
      },
    )
    expect(button('Send')).toBeDisabled()
    await user.selectOptions(field('Category'), 'Office supplies')
    await pause()
    noSlip()
    expect(screen.queryByText('To correct')).not.toBeInTheDocument()
    expect(screen.queryByText('Mia Keller')).not.toBeInTheDocument()
    expect(button('Send')).toBeEnabled()
  })

  test('by mistake gives back what was typed, once the right one is chosen again', async () => {
    const { user, saves } = await open({ ...HOTEL, ...ONE_NIGHT })
    await user.selectOptions(field('Category'), 'Taxi')
    await pause()
    expect(saves().at(-1)).toMatchObject({ city: null, cityId: null, nights: null })
    await user.selectOptions(field('Category'), 'Hotels')
    expect(field('City')).toHaveValue('Zurich')
    expect(field('Nights')).toHaveValue('1')
    await pause()
    expect(saves().at(-1)).toMatchObject(ONE_NIGHT)
  })
})

describe('the day of a booking', () => {
  const warns = policyWith({ longFlight: { level: 'warn', days: 30, travelClass: null } })

  test('that shows just before "Send" is pressed that it was late is asked about first', async () => {
    const { user, submissions } = await open({ ...FLIGHT, bookedOn: '2026-11-01' }, { sheet: warns })
    await user.clear(field('Booked on'))
    await user.type(field('Booked on'), '2026-12-20')
    await user.click(button('Send'))
    const reason = await screen.findByLabelText(/^Why was it booked late\?/)
    await waitFor(() => expect(reason).toHaveFocus())
    expect(submissions()).toEqual([])
    expect(screen.getAllByRole('status').map(({ textContent }) => textContent)).toContain(
      'Booked 16 days before departure. You can say why.',
    )
    await user.click(button('Send'))
    expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  })

  test('cannot be after today where the company is, and that is said at its own field', async () => {
    const { user, saves } = await open({ ...FLIGHT, bookedOn: '2026-11-01' }, { sheet: warns })
    expect(field('Booked on')).toHaveAttribute('max', '2026-12-28')
    await user.clear(field('Booked on'))
    await user.type(field('Booked on'), '2026-12-29')
    await pause()
    expect(field('Booked on')).toHaveAccessibleDescription(/^This day is in the future/)
    expect(field('Date')).not.toBeInvalid()
    // Whatever else is typed is still saved.
    await user.type(field('Merchant'), ' AG')
    await pause()
    expect(saves().at(-1)).toMatchObject({ merchant: 'Nordair AG' })
    expect(JSON.stringify(saves())).not.toContain('2026-12-29')
  })

  test('after the departure is no booking, and both days are to be compared', async () => {
    await open({ ...FLIGHT, departsOn: '2026-12-10' }, { sheet: warns })
    expect(said('The day of the booking is after the departure. Compare both days.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'The booking and the policy' })).not.toBeInTheDocument()
  })

  test('says nothing as long as a city is not in the list', async () => {
    await open(
      { ...FLIGHT, toCity: 'Hinterdorf', toCityId: null },
      {
        sheet: warns,
        more: ({ policy }) => ({
          policy: policy?.booking
            ? { ...policy, booking: { ...policy.booking, flight: null, late: false, missing: ['cities'] } }
            : null,
          findings: [],
        }),
      },
    )
    expect(said(/^One of the two cities is not in the list\. Choose both from the list/)).toBeInTheDocument()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })
})

describe('a limit for a longer time', () => {
  const ride = (id: number, companyAmount: number) => ({
    ...{ ...earlier(id, 'Taxi Morgenrot', 'lunch', companyAmount), subject: null, category: TAXI },
    meal: null,
  })
  const TAXI_RIDE = { ...HOTEL, merchant: 'Taxi West', categoryId: TAXI, amount: 3_080, companyAmount: 3_080 }
  const per = (unit: 'month' | 'year', amount: number) =>
    policyWith({ limits: [{ categoryId: TAXI, unit, amount, level: 'warn' }] })

  test.each([
    ['month', 'The whole month'],
    ['year', 'The whole year'],
  ] as const)('adds up the %s, with the earlier ones in one line', async (unit, whole) => {
    const rides = [1_000, 1_100, 1_200, 1_300, 1_400, 1_500, 1_600].map((amount, index) => ride(91 + index, amount))
    await open(TAXI_RIDE, { sheet: per(unit, 10_000), before: rides })
    const paper = slip()
    // 10 + 11 + 12 + 13 + 14 + 15 + 16 + 30.80 = 121.80
    expect(within(paper).getByRole('heading')).toHaveTextContent(
      new RegExp(`^CHF\\s21\\.80 above the limit for a ${unit}$`),
    )
    const rows = rowsOf(paper)
    expect(rows[0]).toMatch(/^Earlier ones\s*21\.00$/)
    expect(rows.slice(-3)).toEqual(['This expense 30.80', `${whole}121.80`, `Limit for a ${unit}100.00`])
    expect(rows).toHaveLength(9)
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('says how far the person is before it is passed', async () => {
    await open(TAXI_RIDE, { sheet: per('month', 10_000), before: [ride(91, 2_000)] })
    expect(
      said('The policy says up to CHF 100 a month in this category. With this expense you are at CHF 50.80.'),
    ).toBeInTheDocument()
    noSlip()
  })
})

describe('a city that was typed and is known in another country only', () => {
  const block = policyWith({ hotels: { level: 'block' } }, { nights: { elsewhere: 18_000, places: 1 } })
  const elsewhere = ({ city, policy }: Expense): Partial<Expense> =>
    city === 'Zurich' && policy
      ? {
          policy: {
            ...policy,
            amounts: policy.amounts.map((one) => ({ ...one, missing: ['city'], allowed: [], above: null })),
          },
          ...{ missing: ['city'], findings: [] },
        }
      : {}
  const TYPED = { ...HOTEL, city: 'Zurich', cityId: null, nights: 1, country: 'NL', lines: [] }

  test('is to be chosen from the list, and the field says so when the expense cannot go without', async () => {
    const { user, submissions } = await open(TYPED, { sheet: block, more: elsewhere })
    expect(said(/^Zurich is not in the country of this expense\. Choose the city from the list\./)).toBeInTheDocument()
    await user.click(button('Send'))
    await waitFor(() => expect(field('City')).toHaveFocus())
    expect(field('City')).toHaveAccessibleDescription(/^Zurich is not in the country of this expense\./)
    expect(submissions()).toEqual([])
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('is called so only once there is a country', async () => {
    await open({ ...TYPED, country: null }, { more: elsewhere })
    expect(screen.queryByText(/is not in the country of this expense/)).not.toBeInTheDocument()
  })
})

test('a limit that is passed by less than a franc is written to the cent', async () => {
  await open({ ...HOTEL, ...ONE_NIGHT, amount: 22_035, companyAmount: 22_035 })
  expect(within(slip()).getByRole('heading')).toHaveTextContent(/^CHF\s0\.35 above the limit$/)
})

test.each(['receipt-required', 'max-delay'] as const)(
  'another rule of the policy that blocks says who can help too (%s)',
  async (kind) => {
    const found = { kind, level: 'block' as const, rule: null, otherExpenseId: null, explanation: null }
    await open({ ...HOTEL, categoryId: OFFICE }, { more: () => ({ findings: [found], ask: ACME_POLICY.ask }) })
    expect(screen.getByText('It cannot be sent like this.')).toBeInTheDocument()
    expect(screen.getByText('Mia Keller')).toBeInTheDocument()
    expect(screen.getByText('Anna Rossi')).toBeInTheDocument()
    expect(button('Send')).toBeDisabled()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  },
)

test('a limit for each person is not about a table where nobody ate', async () => {
  const limit = { categoryId: OFFICE, unit: 'person', amount: 5_000, level: 'warn' } as const
  await open({ ...HOTEL, categoryId: OFFICE }, { sheet: policyWith({ limits: [limit] }) })
  expect(screen.getByRole('group', { name: 'Who took part' })).toBeInTheDocument()
  expect(said('Who was there? Then you see the limit.')).toBeInTheDocument()
  expect(document.body).not.toHaveTextContent(/table/)
})

describe('when the policy could not be read', () => {
  const answers = { 'GET /api/policy': () => json({ code: 'SERVER_ERROR' }, 500) }
  const named = (name: string) => within(screen.getByRole('group', { name: 'Who was at the table' })).queryByText(name)

  test('the city and the nights that the server needs have their fields all the same', async () => {
    const sheet = policyWith({ hotels: { level: 'block' } }, { nights: { elsewhere: 18_000, places: 1 } })
    const { user } = await open({ ...HOTEL, amount: 15_000, companyAmount: 15_000 }, { sheet, answers })
    await user.click(button('Send'))
    await waitFor(() => expect(field('City')).toHaveFocus())
    await user.type(field('City'), 'Bern')
    await user.type(field('Nights'), '1')
    await user.click(button('Send'))
    expect(await screen.findByRole('heading', { name: 'Expense sent' })).toBeInTheDocument()
  })

  test('so have the people, who are counted', async () => {
    const sheet = policyWith({ guests: { level: 'block', amount: 8_000 } })
    const { user, saves } = await open({ ...DINNER, attendees: [], people: null }, { sheet, answers })
    await user.type(field('Add a person'), 'Luc Morel{Enter}Nina Berg{Enter}')
    await pause()
    expect(saves().at(-1)).toMatchObject({ attendees: ['Luc Morel', 'Nina Berg'], people: 2 })
  })

  test('the person is at the table once the server counts there, and stays away after leaving', async () => {
    const { user, saves } = await open(HOTEL, { answers })
    await user.selectOptions(field('Category'), 'Meals')
    await pause()
    await waitFor(() => expect(named('Ada')).toBeVisible())
    await user.type(field('Add a person'), 'Nina Berg{Enter}')
    await pause()
    expect(saves().at(-1)).toMatchObject({ attendees: ['Ada', 'Nina Berg'], people: 2 })

    await user.click(button('Remove Ada'))
    await user.click(button('Remove Nina Berg'))
    await pause()
    expect(saves().at(-1)).toMatchObject({ attendees: [], people: null })
    await pause()
    expect(named('Ada')).toBeNull()
  })

  test('nobody is added to an expense that was only opened', async () => {
    const { saves } = await open({ ...DINNER, attendees: [], people: null }, { answers })
    await pause()
    expect(named('Ada')).toBeNull()
    expect(saves()).toEqual([])
  })
})

describe('on a phone', () => {
  const width = window.innerWidth
  beforeEach(() => {
    window.innerWidth = 390
  })
  afterEach(() => {
    window.innerWidth = width
  })

  test('the currency beside the amount is said by its code, and its name stays in the list', async () => {
    await open({ ...HOTEL, ...ONE_NIGHT })
    expect(field('Currency')).toHaveDisplayValue('CHF')
    expect(within(field('Currency')).getAllByRole('option', { name: 'CHF, Swiss Franc' })).not.toHaveLength(0)
  })

  test('it keeps its name in a company without a policy, where it has the whole width', async () => {
    await open(HOTEL, { sheet: { ...ACME_POLICY, isSet: false } })
    expect(field('Currency')).toHaveDisplayValue('CHF, Swiss Franc')
  })
})

test('a rule that only informs says the limit, and asks nothing', async () => {
  const sheet = taxiUpTo(5_000, 'inform' as Level)
  await open({ ...HOTEL, categoryId: TAXI, amount: 7_200, companyAmount: 7_200 }, { sheet })
  expect(
    said(/^The policy says up to CHF 50 for an expense in this category\. .* CHF 22 above it\./),
  ).toBeInTheDocument()
  noSlip()
  expect(button('Send')).toBeEnabled()
})

test('in a report the reason is asked for when the report is sent, and not twice', async () => {
  const { user } = await open({ ...HOTEL, ...ONE_NIGHT })
  await user.selectOptions(screen.getByLabelText('Report'), 'Zurich fair')
  expect(slip()).toHaveTextContent('You can say why when you send the report.')
  expect(screen.queryByLabelText(/^Why did it cost more\?/)).not.toBeInTheDocument()
})

test.each(['de', 'fr', 'it'] as const)(
  'the slip and its question are in the language of the person (%s)',
  async (language) => {
    await open({ ...HOTEL, ...ONE_NIGHT })
    await act(() => applyLanguage(language))
    const words = {
      de: ['über der Limite', 'Warum hat es mehr gekostet?', 'für eine Nacht in Zurich'],
      fr: ['dessus de la limite', 'Pourquoi cela a-t-il coûté plus', 'pour une nuit à Zurich'],
      it: ['oltre il limite', 'Perché è costato di più?', 'per una notte a Zurich'],
    }[language]
    for (const text of words) expect(document.body.textContent?.replaceAll('\u00a0', ' ')).toContain(text)
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  },
)
