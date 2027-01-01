import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, idOf, ownRate, signInTo } from '../configure/fakeCompany.ts'
import type { OfficialOption } from '../configure/types.ts'

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-12T10:00:00Z') }))
afterEach(() => void vi.useRealTimers())

async function open(roles: Role[], company = acme(), answers = {}) {
  const user = userEvent.setup()
  const signedIn = signInTo(company, roles, answers)
  renderApp('/settings/mileage')
  await screen.findByRole('heading', { name: 'Today' })
  return { user, ...signedIn }
}
const vehicle = (name: string) => screen.getByRole('listitem', { name })
const dialog = () => within(screen.getByRole('dialog'))
const textOf = (element: Element) => element.textContent?.replaceAll('\u00a0', ' ')

/** The value of a cell, without the name of its column that a narrow screen shows. */
const cellText = (cell: Element) => cell.lastChild?.textContent?.replaceAll('\u00a0', ' ')

async function type(user: ReturnType<typeof userEvent.setup>, amount: string, day: string) {
  await user.type(dialog().getByLabelText('Amount per km, in CHF'), amount)
  await user.clear(dialog().getByLabelText('First day'))
  await user.type(dialog().getByLabelText('First day'), day)
}

test('each vehicle says what it pays today, and where that comes from', async () => {
  const company = acme()
  company.mileage.rates.push(
    ownRate(31, { vehicleKind: 'motorcycle' }),
    ownRate(32, { vehicleKind: 'motorcycle', fromDay: '2026-04-01', perKm: '0.5' }),
  )
  await open(['manager'], company)
  expect(textOf(vehicle('Car'))).toContain('CHF 0.75 per km')
  expect(textOf(vehicle('Car'))).toContain('Official rate')
  expect(textOf(vehicle('Motorcycle'))).toContain('CHF 0.45 per km')
  expect(textOf(vehicle('Motorcycle'))).toContain('Set by Jonas Weber, since 1 February 2026')
  expect(textOf(vehicle('Motorcycle'))).toContain('From 1 April 2026: CHF 0.50 per km')
  expect(textOf(vehicle('Bicycle'))).toContain('cannot be paid until a rate is set')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a manager sets a rate from today on, and reads first what changes', async () => {
  const { user, sent } = await open(['manager'])
  await user.click(screen.getByRole('button', { name: 'Use our own rate: Car' }))
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/^Official: CHF.0\.75 per km$/)
  await type(user, '0,80', '2026-03-11')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  expect(dialog().getByLabelText('First day')).toHaveAccessibleDescription(/This day has passed/)
  expect(sent()).toEqual([])
  await user.clear(dialog().getByLabelText('First day'))
  await user.type(dialog().getByLabelText('First day'), '2026-03-12')
  expect(textOf(screen.getByRole('dialog'))).toContain(
    'From 12 March 2026: CHF 0.80 per km. Before: CHF 0.75 per km. Trips already sent keep their amount.',
  )
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  await waitFor(() => expect(textOf(vehicle('Car'))).toContain('CHF 0.80 per km'))
  expect(sent()).toEqual([
    {
      key: 'PUT /api/mileage/rates',
      body: { vehicleKind: 'car', fromDay: '2026-03-12', perKm: '0.80', expectedPerKm: null },
    },
  ])
})

test('an accountant has the same limit, also when they manage people', async () => {
  const { user } = await open(['accountant', 'manager'])
  expect(screen.getByText(/You can set a rate from today on/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Set a rate: Moped' }))
  expect(dialog().getByLabelText('First day')).toHaveAttribute('min', '2026-03-12')
})

test('an administrator sets a rate for any day', async () => {
  const { user, sent } = await open(['admin'])
  expect(screen.queryByText(/You can set a rate from today on/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Set a rate: Bicycle' }))
  await type(user, '0.25', '2026-01-01')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  await waitFor(() => expect(textOf(vehicle('Bicycle'))).toContain('CHF 0.25 per km'))
  expect(sent()).toEqual([
    {
      key: 'PUT /api/mileage/rates',
      body: { vehicleKind: 'bicycle', fromDay: '2026-01-01', perKm: '0.25', expectedPerKm: null },
    },
  ])
})

test('an amount that is none is not sent, and a refusal keeps what was typed', async () => {
  const { user, sent } = await open(['admin'], acme(), {
    'PUT /api/mileage/rates': () => json({ code: 'FORBIDDEN' }, 403),
  })
  await user.click(screen.getByRole('button', { name: 'Set a rate: Moped' }))
  const amount = dialog().getByLabelText('Amount per km, in CHF')
  await user.type(amount, '0.00')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  expect(amount).toHaveAccessibleDescription(/Enter an amount above zero/)
  expect(sent()).toEqual([])
  await user.clear(amount)
  await user.type(amount, '0.3')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  expect(await dialog().findByText(/^Your roles do not allow this\./)).toBeInTheDocument()
  expect(amount).toHaveValue('0.3')
})

test('a rate that has begun is removed by an administrator only, who reads what comes back', async () => {
  const started = () => {
    const company = acme()
    company.mileage.rates.push(
      ownRate(31, { fromDay: '2026-01-01', perKm: '0.70' }),
      ownRate(32, { fromDay: '2026-02-01', perKm: '0.90' }),
      ownRate(33, { fromDay: '2026-05-01', perKm: '1.00' }),
    )
    return company
  }
  const { user, sent } = await open(['admin'], started())
  await user.click(screen.getByRole('button', { name: 'Remove: Car, 1 February 2026' }))
  expect(textOf(screen.getByRole('dialog'))).toContain(
    'Car, from 1 February 2026: CHF 0.70 per km instead of CHF 0.90 per km.',
  )
  await user.click(dialog().getByRole('button', { name: 'Remove the rate' }))
  await waitFor(() => expect(textOf(vehicle('Car'))).toContain('CHF 0.70 per km'))
  expect(sent().map(({ key }) => key)).toEqual([`DELETE /api/mileage/rates/${idOf(32)}`])
})

test('the company goes back to the official rate from a day on, and keeps its own until then', async () => {
  const company = acme()
  company.mileage.rates.push(
    ownRate(31, { fromDay: '2026-01-01', perKm: '0.70' }),
    ownRate(32, { fromDay: '2026-02-01', perKm: '0.90' }),
  )
  // Both have begun before today, and a manager still has a way back.
  const { user, sent } = await open(['manager'], company)
  await user.click(screen.getByRole('button', { name: 'Back to the official rate: Car' }))
  expect(dialog().queryByLabelText('Amount per km, in CHF')).not.toBeInTheDocument()
  const day = dialog().getByLabelText('First day')
  expect(day).toHaveAttribute('min', '2026-03-12')
  await user.clear(day)
  await user.type(day, '2026-04-01')
  expect(textOf(screen.getByRole('dialog'))).toContain(
    'From 1 April 2026: CHF 0.75 per km. Before: CHF 0.90 per km. Trips already sent keep their amount.',
  )
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Back to the official rate' }))
  expect(
    await screen.findByText('Saved. The official rate counts from 1 April 2026.', { selector: 'p' }),
  ).toBeInTheDocument()
  expect(sent()).toEqual([
    {
      key: 'PUT /api/mileage/rates',
      body: { vehicleKind: 'car', fromDay: '2026-04-01', perKm: null, expectedPerKm: '0.90' },
    },
  ])
  expect(textOf(vehicle('Car'))).toContain('CHF 0.90 per km')
  expect(textOf(vehicle('Car'))).toContain('From 1 April 2026: CHF 0.75 per km, set by Ada')
})

test('once the company went back, the official rate counts', async () => {
  const company = acme()
  company.mileage.rates.push(ownRate(31, {}), ownRate(32, { fromDay: '2026-03-01', perKm: null }))
  const { user } = await open(['manager'], company)
  expect(textOf(vehicle('Car'))).toContain('CHF 0.75 per km')
  expect(textOf(vehicle('Car'))).toContain('Official rate')
  expect(screen.queryByRole('button', { name: 'Back to the official rate: Car' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Use our own rate: Car' }))
  await type(user, '0.80', '2026-03-12')
  expect(textOf(screen.getByRole('dialog'))).toContain('CHF 0.80 per km. Before: CHF 0.75 per km.')
})

test('a day that has passed says that the trips since then are calculated again', async () => {
  const company = acme()
  company.mileage.rates.push(ownRate(31, { fromDay: '2026-01-01', perKm: '0.70' }))
  const { user } = await open(['admin'], company)
  const again = /Trips made from 1 January 2026 on and not sent yet are calculated again\./
  await user.click(screen.getByRole('button', { name: 'Remove: Car, 1 January 2026' }))
  expect(dialog().getByText(again)).toBeInTheDocument()
  await user.click(dialog().getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Change: Car' }))
  await type(user, '0.80', '2026-01-01')
  expect(dialog().getByText(again)).toBeInTheDocument()
})

test('the history lists every decision, also about a rate that is gone', async () => {
  const company = acme()
  const [max, eva] = [
    { id: idOf(51), name: 'Max' },
    { id: idOf(52), name: 'Eva' },
  ]
  const car = { vehicleKind: 'car' as const, fromDay: '2026-03-12' }
  company.mileage.changes = [
    { ...car, id: idOf(64), before: '0.80', after: null, by: eva, at: '2026-03-12T09:00:00.000Z' },
    { ...car, id: idOf(63), before: '0.90', after: '0.80', by: eva, at: '2026-03-11T09:00:00.000Z' },
    { ...car, id: idOf(62), before: '10.00', after: '0.90', by: max, at: '2026-03-10T09:00:00.000Z' },
    { ...car, id: idOf(61), before: null, after: '10.00', by: max, at: '2026-03-10T08:00:00.000Z' },
  ]
  await open(['manager'], company)
  const [, ...rows] = within(screen.getByRole('table', { name: 'History' })).getAllByRole('row')
  expect(rows.map((row) => within(row).getAllByRole('cell').map(cellText))).toEqual([
    ['Eva', 'Car', 'CHF 0.80', 'Official rate', '12 March 2026'],
    ['Eva', 'Car', 'CHF 0.90', 'CHF 0.80', '12 March 2026'],
    ['Max', 'Car', 'CHF 10.00', 'CHF 0.90', '12 March 2026'],
    ['Max', 'Car', 'Official rate', 'CHF 10.00', '12 March 2026'],
  ])
  expect(screen.getByRole('rowheader', { name: '11 March 2026' })).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('the day of a decision is that of the country of the company', async () => {
  const company = acme()
  // One in the morning of the 11th in Zurich.
  const at = '2026-03-11T00:30:00.000Z'
  const lateInTheEvening = '2026-03-10T23:30:00.000Z'
  const by = { id: idOf(51), name: 'Max' }
  const change = { vehicleKind: 'car' as const, fromDay: '2026-03-12', before: null, after: '0.80', by }
  company.mileage.changes = [
    { ...change, id: idOf(62), at },
    { ...change, id: idOf(61), at: lateInTheEvening },
  ]
  await open(['manager'], company)
  expect(screen.getAllByRole('rowheader', { name: '11 March 2026' })).toHaveLength(2)
})

const sure = () => within(screen.getByRole('dialog', { name: 'Is this what you want?' }))

test.each([
  ['1.51', /more than twice the official one/],
  ['0.37', /less than half of the official one/],
])('a rate far from the official one (%s) asks once more, with what will happen', async (amount, words) => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Use our own rate: Car' }))
  await type(user, amount, '2026-03-12')
  const form = within(screen.getByRole('dialog', { name: 'Our own rate: Car' }))
  await user.click(form.getByRole('button', { name: 'Save the rate' }))
  const text = sure().getByText(words)
  expect(textOf(text)).toContain(`CHF ${amount} per km`)
  expect(textOf(text)).toContain('CHF 0.75 per km')
  expect(textOf(text)).toContain('from 12 March 2026 on')
  expect(sent()).toEqual([])
  await user.click(sure().getByRole('button', { name: 'Save all the same' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent()).toHaveLength(1)
})

test('a rate up to twice the official one, or down to half of it, asks nothing more', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Use our own rate: Car' }))
  await type(user, '1.50', '2026-03-12')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  await waitFor(() => expect(sent()).toHaveLength(1))
})

test('a rate that somebody else changed meanwhile is not overwritten, and both values are said', async () => {
  const company = acme()
  company.mileage.rates.push(ownRate(31, { perKm: '0.70' }))
  let isFirst = true
  const { user, sent } = await open(['admin'], company, {
    'PUT /api/mileage/rates': (body: object) => {
      if (!isFirst) return json({ id: idOf(32), ...body })
      isFirst = false
      company.mileage.rates.push(ownRate(32, { fromDay: '2026-03-12', perKm: '0.95' }))
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Change: Car' }))
  await type(user, '0.80', '2026-03-12')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  const alert = await dialog().findByText(/^Someone else changed this meanwhile/)
  expect(textOf(alert)).toContain('It is now: CHF 0.95 per km. You chose: CHF 0.80 per km.')
  expect(dialog().getByLabelText('Amount per km, in CHF')).toHaveValue('0.80')
  await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent().map(({ body }) => (body as { expectedPerKm: string }).expectedPerKm)).toEqual(['0.70', '0.95'])
})

test('a rate that changed since is not removed before the person has read what it is now', async () => {
  const company = acme()
  company.mileage.rates.push(ownRate(31, { perKm: '0.70' }))
  const asked: string[] = []
  const { user } = await open(['admin'], company, {
    [`DELETE /api/mileage/rates/${idOf(31)}`]: (_body: unknown, request: Request) => {
      asked.push(new URL(request.url).search)
      if (asked.length > 1) {
        company.mileage.rates = []
        return new Response(null, { status: 204 })
      }
      company.mileage.rates = [ownRate(31, { perKm: '0.95' })]
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Remove: Car, 1 February 2026' }))
  await user.click(dialog().getByRole('button', { name: 'Remove the rate' }))
  expect(await dialog().findByText(/^Someone else changed this rate meanwhile/)).toBeInTheDocument()
  expect(textOf(screen.getByRole('dialog'))).toContain('CHF 0.75 per km instead of CHF 0.95 per km.')
  await user.click(dialog().getByRole('button', { name: 'Remove the rate' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(asked).toEqual(['?expectedPerKm=0.70', '?expectedPerKm=0.95'])
})

test('a manager removes only what has not begun', async () => {
  const company = acme()
  company.mileage.rates.push(ownRate(31, {}), ownRate(33, { fromDay: '2026-05-01', perKm: '1.00' }))
  await open(['manager'], company)
  expect(screen.queryByRole('button', { name: 'Remove: Car, 1 February 2026' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove: Car, 1 May 2026' })).toBeInTheDocument()
})

// Its country has none, or has one in another currency than that of the company.
test('a company without an official rate reads so', async () => {
  const company = acme()
  company.mileage.country.options = []
  await open(['admin'], company)
  expect(screen.getByText('There is no official rate for your company')).toBeInTheDocument()
  expect(screen.getByText('Nobody has set a rate yet.')).toBeInTheDocument()
})

test('a yearly scale is shown by class, as the country publishes it', async () => {
  const company = acme()
  const scale = (variant: string, perKm: string): OfficialOption => ({
    id: `car-${variant}`,
    vehicle: 'car',
    variant,
    system: null,
    purpose: 'any',
    source: 'country',
    rule: {
      kind: 'scale',
      currency: 'EUR',
      includesFuel: true,
      roundsUpKilometre: false,
      bands: [
        { upToKm: 5000, perKm, plus: '0' },
        { upToKm: 20_000, perKm: '0.316', plus: '1065' },
        { upToKm: null, perKm: '0.370', plus: '0' },
      ],
    },
    limits: { yearlyKm: null, monthlyAmount: null },
    knownUntil: null,
  })
  company.mileage.country.options = [scale('3-cv-or-less', '0.529'), scale('over-5-cv', '0.606')]
  const { user } = await open(['admin'], company)
  expect(textOf(vehicle('Car'))).toContain('Official yearly scale')
  expect(within(vehicle('Car')).queryByRole('table')).not.toBeInTheDocument()
  const see = within(vehicle('Car')).getByRole('button', { name: 'See the official rates: Car' })
  await user.click(see)
  expect(see).toHaveAttribute('aria-expanded', 'true')
  const table = within(vehicle('Car')).getByRole('table')
  expect(within(table).getAllByRole('columnheader').map(textOf)).toEqual([
    'Class',
    'Up to 5,000 km',
    'Up to 20,000 km',
    'Above',
  ])
  expect(within(table).getByRole('row', { name: '3 CV or less 0.529 0.316 + 1,065 0.370' })).toBeInTheDocument()
  expect(within(table).getByRole('row', { name: /^Over 5 CV 0\.606/ })).toBeInTheDocument()
  await user.click(see)
  expect(within(vehicle('Car')).queryByRole('table')).not.toBeInTheDocument()
})

describe('a company that counts in miles', () => {
  /** In the United States unless another country is named: none of them has an official rate here. */
  function inMiles(country = 'US') {
    const company = acme()
    Object.assign(company.settings, { country, currency: 'USD', timeZone: 'America/New_York', distanceUnit: 'mile' })
    company.mileage.country.options = []
    return company
  }
  const STEPS = /^Reimbear pays your rate for every mile\. If your country has another one/

  test('sets what a mile pays, and is not told of rules that Reimbear does not have', async () => {
    const { user, sent } = await open(['admin'], inMiles())
    expect(screen.getByText('Reimbear knows no official rate for your country')).toBeInTheDocument()
    expect(screen.queryByText(/so the rules of that country count/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Set a rate: Car' }))
    await user.type(dialog().getByLabelText('Amount per mile, in USD'), '0.765')
    expect(dialog().queryByText(STEPS)).not.toBeInTheDocument()
    expect(textOf(screen.getByRole('dialog'))).toContain('From 12 March 2026: USD 0.765 per mile. Before: No rate.')
    expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
    await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
    await waitFor(() => expect(textOf(vehicle('Car'))).toContain('USD 0.765 per mile'))
    expect(textOf(vehicle('Car'))).toContain('Our own rate')
    expect(sent()).toEqual([
      {
        key: 'PUT /api/mileage/rates',
        body: { vehicleKind: 'car', fromDay: '2026-03-12', perMile: '0.765', expectedPerKm: null },
      },
    ])
    // Once there is one, nothing is missing any more.
    expect(screen.queryByText('Reimbear knows no official rate for your country')).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Per mile' })).toBeInTheDocument()
  })

  test('changes and removes a rate by the mile as it was seen', async () => {
    const company = inMiles()
    company.mileage.rates.push(ownRate(31, { perKm: null, perMile: '0.70' }))
    const asked: string[] = []
    const { user, sent } = await open(['admin'], company, {
      [`DELETE /api/mileage/rates/${idOf(31)}`]: (_body: unknown, request: Request) => {
        asked.push(new URL(request.url).search)
        return new Response(null, { status: 204 })
      },
    })
    await user.click(screen.getByRole('button', { name: 'Change: Car' }))
    await user.type(dialog().getByLabelText('Amount per mile, in USD'), '0.8')
    await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(sent()[0]?.body).toMatchObject({ perMile: '0.8', expectedPerMile: '0.70' })
    await user.click(screen.getByRole('button', { name: 'Remove: Car, 1 February 2026' }))
    expect(textOf(screen.getByRole('dialog'))).toContain('No rate instead of USD 0.70 per mile.')
    await user.click(dialog().getByRole('button', { name: 'Remove the rate' }))
    await waitFor(() => expect(asked).toEqual(['?expectedPerMile=0.70']))
  })

  test('says which unit each rate has after the company changed it', async () => {
    const company = inMiles()
    company.mileage.rates.push(
      ownRate(31, { perKm: '0.45' }),
      ownRate(32, { fromDay: '2026-03-01', perKm: null, perMile: '0.765' }),
    )
    const by = { id: idOf(51), name: 'Max' }
    const change = { id: idOf(61), vehicleKind: 'car' as const, fromDay: '2026-03-01', by, at: '2026-03-01T15:00:00Z' }
    company.mileage.changes = [{ ...change, before: '0.45', after: '0.765', afterUnit: 'mile' }]
    await open(['admin'], company)
    const rowsOf = (name: string) =>
      within(screen.getByRole('table', { name }))
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell').map(cellText))
    expect(screen.getByRole('columnheader', { name: 'Rate' })).toBeInTheDocument()
    expect(rowsOf('Our own rates').map(([rate]) => rate)).toEqual(['USD 0.765 per mile', 'USD 0.45 per km'])
    expect(rowsOf('History')).toEqual([['Max', 'Car', 'USD 0.45 per km', 'USD 0.765 per mile', '1 March 2026']])
  })

  test('reads that an own rate has no steps, where its country is known to have some', async () => {
    const company = inMiles('GB')
    const { user } = await open(['admin'], company)
    expect(screen.queryByText(STEPS)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Set a rate: Car' }))
    expect(dialog().getByText(STEPS)).toBeInTheDocument()
    await user.type(dialog().getByLabelText('Amount per mile, in USD'), '0.55')
    await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // It stays on the page while the rate counts: that is when the step is reached.
    expect(screen.getByText(STEPS)).toBeInTheDocument()
  })

  test('is asked about a rate far from an official one, which is by the kilometre', async () => {
    const company = acme()
    company.settings.distanceUnit = 'mile'
    const { user, sent } = await open(['admin'], company)
    expect(textOf(vehicle('Car'))).toContain('CHF 0.75 per km')
    await user.click(screen.getByRole('button', { name: 'Use our own rate: Car' }))
    // CHF 0.75 a kilometre are CHF 1.207 a mile, so 2.41 is within twice as much and 2.42 is not.
    const amount = dialog().getByLabelText('Amount per mile, in CHF')
    await user.type(amount, '2.42')
    await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
    expect(textOf(sure().getByText(/more than twice/))).toContain('CHF 2.42 per mile')
    await user.click(sure().getByRole('button', { name: 'Go back' }))
    await user.clear(amount)
    await user.type(amount, '2.41')
    await user.click(dialog().getByRole('button', { name: 'Save the rate' }))
    await waitFor(() => expect(sent()).toHaveLength(1))
  })
})
