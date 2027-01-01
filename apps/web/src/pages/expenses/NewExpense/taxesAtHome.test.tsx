import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { WITHOUT_POLICY } from '../../../../test/without-policy.ts'
import { acme, idOf, signInTo } from '../configure/fakeCompany.ts'
import type { Changes, Expense } from './form.ts'

const ID = idOf(70)
const LUNCH: Expense = {
  ...{ id: ID, version: 1, kind: 'purchase', reportId: null, spentOn: '2026-03-05', datePrinted: null },
  ...{ merchant: 'Diner', merchantLatin: null, note: null, categoryId: idOf(1), projectId: null },
  ...{ tip: null, rate: null, rateSource: 'same', rateDay: null, receiptId: null, confirmedFields: [] },
  ...{ attendees: [], trip: null, wasSent: false, missing: [], findings: [] },
  ...{ country: 'US', currency: 'USD', currencyDigits: 2, amount: 4690, companyAmount: 4690 },
  lines: [{ vatRate: 0, gross: 4690, vat: 0 }],
  taxes: [{ label: 'Sales Tax', rate: null, amount: 382 }],
  ...WITHOUT_POLICY,
}

/** Opens an expense of a company in this place, whose server takes each change with what it drops. */
async function open(
  place: object,
  stored: Expense,
  own: { rate: number; label: string }[] = [],
  answers: Parameters<typeof signInTo>[2] = {},
) {
  const company = acme()
  Object.assign(company.settings, place)
  for (const category of company.categories) category.needsAttendees = false
  const inForce = own.map((rate, index) => ({ id: idOf(50 + index), from: '2019-10-01', until: null, ...rate }))
  company.vatRates = { country: null, own: inForce, ownOnOtherDays: [] }
  let expense = stored
  const { sent } = signInTo(company, ['employee'], {
    'GET /api/companies/current': () => json(place),
    'GET /api/expenses': () => json({ expenses: [], next: null }),
    'GET /api/people/me': () => json({ manager: null, substitute: null, readingSeen: true }),
    [`GET /api/expenses/${ID}`]: () => json(expense),
    [`PATCH /api/expenses/${ID}`]: (body) => {
      const { version, ...changes } = body as Changes & { version: number }
      const { taxes } = expense
      const isByRate = changes.lines !== undefined
      expense = { ...expense, ...changes, ...(isByRate && { taxes: [], missing: [] }), version: version + 1 } as Expense
      const dropped = isByRate && taxes.length > 0 && { lines: [], taxes, chargedAmount: null, typedRate: null }
      return json({ ...expense, dropped: dropped || null })
    },
    ...answers,
  })
  renderApp(`/expenses/${ID}`)
  await screen.findByLabelText('Merchant')
  return { user: userEvent.setup(), sent }
}

test('at home in New York, the taxes are typed as they are printed, and no rate is asked for', async () => {
  const newYork = { country: 'US', currency: 'USD', timeZone: 'America/New_York', taxMode: 'printed' }
  const { user, sent } = await open(newYork, LUNCH)
  expect(screen.getByRole('group', { name: 'Taxes' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Rate 1')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Name of tax 1')).toHaveValue('Sales Tax')
  expect(screen.getByText(/^As printed on the receipt, or empty if there are none\. They are part/)).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.type(screen.getByLabelText('Name of tax 1'), ' 8.875%')
  await waitFor(() => expect(sent()).toHaveLength(1), { timeout: 4000 })
  expect(sent()[0]?.body).toEqual({ version: 1, taxes: [{ label: 'Sales Tax 8.875%', rate: null, amount: 382 }] })
})

test('a draft from before the company had rates proposes its line, and says what becomes of the taxes', async () => {
  const tokyo = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo', taxMode: 'rates' }
  const taxes = [{ label: 'Consumption tax', rate: 1000, amount: 100 }]
  const stored: Expense = {
    ...{ ...LUNCH, country: 'JP', currency: 'JPY', currencyDigits: 0, amount: 1100, companyAmount: 1100, taxes },
    ...{ lines: [{ vatRate: 0, gross: 1100, vat: 0 }], missing: ['lines'] },
  }
  const own = [
    { rate: 800, label: 'Food' },
    { rate: 1000, label: 'Consumption tax' },
  ]
  const { user, sent } = await open(tokyo, stored, own)
  expect(screen.getByRole('group', { name: 'Tax' })).toBeInTheDocument()
  // The names of the rates come a moment after the expense.
  await waitFor(() => expect(screen.getByLabelText('Rate 1')).toHaveDisplayValue('10%, Consumption tax'))
  expect(screen.getByLabelText('Tax 1')).toHaveValue('100')
  await user.type(screen.getByLabelText('Merchant'), ' Kanda')
  expect(await screen.findByText(/^Your company now enters taxes by rate/, {}, { timeout: 4000 })).toHaveTextContent(
    /Consumption tax \(JPY.100\)/,
  )
  expect(sent()[0]?.body).toMatchObject({ lines: [{ vatRate: 1000, gross: 1100, vat: 100 }] })
  expect(screen.queryByText(/You changed the country/)).not.toBeInTheDocument()
})

test('the company changes its way while the form is open: it asks in the new one, and keeps what was typed', async () => {
  const newYork = { country: 'US', currency: 'USD', timeZone: 'America/New_York' }
  let taxMode = 'printed'
  const { user, sent } = await open(newYork, LUNCH, [], {
    'GET /api/accounting-settings': () => json({ ...acme().settings, ...newYork, taxMode }),
    [`PATCH /api/expenses/${ID}`]: (body) => {
      const { version, ...changes } = body as Changes & { version: number }
      if (changes.taxes?.length) return json({ code: 'TAXES_IN_WRONG_PLACE' }, 422)
      return json({ ...LUNCH, ...changes, taxes: [], version: version + 1, dropped: null })
    },
  })
  taxMode = 'rates'
  await user.type(screen.getByLabelText('Merchant'), ' on 5th')
  await user.type(screen.getByLabelText('Name of tax 1'), ' 8.875%')

  expect(await screen.findByLabelText('Rate 1', {}, { timeout: 4000 })).toBeInTheDocument()
  expect(screen.queryByLabelText('Name of tax 1')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Merchant')).toHaveValue('Diner on 5th')
  await waitFor(() => expect(sent().length).toBeGreaterThan(1), { timeout: 4000 })
  // It stays once the refusal beside the buttons is gone.
  await waitFor(() => expect(document.querySelector('[data-field="status"]')).toBeNull())
  expect(screen.getByText(/^The taxes do not fit the way in which your company enters them/)).toBeInTheDocument()
  expect(sent().at(-1)?.body).toMatchObject({ merchant: 'Diner on 5th' })
  expect(sent().at(-1)?.body).not.toHaveProperty('taxes')
})

test('a refusal of the taxes for another reason is shown, and the settings are not read again and again', async () => {
  const settings = { country: 'US', currency: 'USD', timeZone: 'America/New_York', taxMode: 'printed' }
  let asked = 0
  const { user, sent } = await open(settings, LUNCH, [], {
    'GET /api/accounting-settings': () => {
      asked += 1
      return json({ ...acme().settings, ...settings })
    },
    [`PATCH /api/expenses/${ID}`]: () => json({ code: 'TAXES_IN_WRONG_PLACE' }, 422),
  })
  const before = asked
  await user.type(screen.getByLabelText('Name of tax 1'), ' 8.875%')
  await waitFor(() => expect(asked).toBe(before + 1), { timeout: 4000 })
  // Longer than the pause before a change is saved, twice.
  await new Promise((resolve) => setTimeout(resolve, 2500))
  expect(asked).toBe(before + 1)
  expect(sent().length).toBeLessThan(4)
  expect(screen.getByText(/^The taxes do not fit the way/)).toBeInTheDocument()
})

test('a change of something else says too that the company asks for the rate now', async () => {
  const newYork = { country: 'US', currency: 'USD', timeZone: 'America/New_York' }
  let taxMode = 'printed'
  const { user } = await open(newYork, { ...LUNCH, taxes: [] }, [], {
    'GET /api/accounting-settings': () => json({ ...acme().settings, ...newYork, taxMode }),
    [`PATCH /api/expenses/${ID}`]: (body) => {
      const { version, ...changes } = body as Changes & { version: number }
      const expense = { ...LUNCH, lines: [], ...changes, taxes: [], version: version + 1 }
      return json({ ...expense, missing: expense.lines.length === 0 ? ['lines'] : [], dropped: null })
    },
  })
  taxMode = 'rates'
  await user.type(screen.getByLabelText('Merchant'), ' on 5th')
  const rate = await screen.findByLabelText('Rate 1', {}, { timeout: 4000 })
  // Nothing is chosen for the person, and above all not "No tax".
  expect(rate).toHaveDisplayValue('Choose a rate')
  expect(await screen.findByText(/^The taxes do not fit the way/)).toBeInTheDocument()
})

/** An expense without taxes that is saved and complete, and a server that now misses its rate. */
async function openSaved(settings: () => Response) {
  const refusal = { id: ID, reportId: null, code: 'EXPENSES_INCOMPLETE', missing: ['lines'] }
  let stored: Expense = { ...LUNCH, taxes: [] }
  return open({ country: 'US', currency: 'USD', timeZone: 'America/New_York' }, stored, [], {
    'GET /api/accounting-settings': settings,
    [`PATCH /api/expenses/${ID}`]: (body) => {
      const { version, ...changes } = body as Changes & { version: number }
      const lines = (changes.lines ?? []) as Expense['lines']
      stored = { ...stored, lines, missing: lines.length === 0 ? ['lines'] : [], version: version + 1 }
      return json({ ...stored, dropped: null })
    },
    'POST /api/expenses/submit': () => json({ results: [refusal] }),
  })
}

test('whoever only sends, and types nothing, is asked for the rate too', async () => {
  const settings = { ...acme().settings, country: 'US', currency: 'USD', timeZone: 'America/New_York' }
  let taxMode = 'printed'
  const { user, sent } = await openSaved(() => json({ ...settings, taxMode }))
  taxMode = 'rates'
  await user.click(screen.getByRole('button', { name: 'Send' }))

  const rate = await screen.findByLabelText('Rate 1')
  expect(rate).toHaveDisplayValue('Choose a rate')
  await waitFor(() => expect(rate).toHaveFocus())
  expect(await screen.findByText(/^The taxes do not fit the way/)).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Tax' })).toHaveAccessibleDescription(/rate/)

  await user.selectOptions(rate, 'No tax')
  await user.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sent().at(-1)?.body).toMatchObject({ expenses: [{ id: ID, version: 2 }] }))
  expect(sent().map(({ body }) => body)).toContainEqual({ version: 1, lines: [{ vatRate: 0, gross: 4690, vat: 0 }] })
})

test('when the settings cannot be read again, sending says why it did nothing, and the next try reads them', async () => {
  const settings = { ...acme().settings, country: 'US', currency: 'USD', timeZone: 'America/New_York' }
  let answer = () => json({ ...settings, taxMode: 'printed' })
  const { user } = await openSaved(() => answer())
  answer = () => json({ code: 'SERVER_ERROR' }, 500)
  const send = screen.getByRole('button', { name: 'Send' })
  await user.click(send)
  expect(await screen.findByText(/^The taxes do not fit the way/)).toBeInTheDocument()
  await waitFor(() => expect(document.querySelector('[data-field="status"]')).toHaveFocus())
  expect(screen.queryByLabelText('Rate 1')).not.toBeInTheDocument()

  answer = () => json({ ...settings, taxMode: 'rates' })
  await user.click(send)
  expect(await screen.findByLabelText('Rate 1')).toBeInTheDocument()
  await waitFor(() => expect(document.querySelector('[data-field="status"]')).toBeNull())
})
