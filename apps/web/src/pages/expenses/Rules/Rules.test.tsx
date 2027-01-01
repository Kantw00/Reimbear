import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, idOf, ownRate, signInTo } from '../configure/fakeCompany.ts'

async function open(roles: Role[], company = acme(), answers = {}) {
  const user = userEvent.setup()
  const signedIn = signInTo(company, roles, answers)
  renderApp('/settings/rules')
  await screen.findByRole('heading', { name: 'Missing receipt' })
  return { user, ...signedIn }
}
const rule = (name: string) => within(screen.getByRole('group', { name }))

test('an administrator changes the rules, and nothing counts before it is saved', async () => {
  const { user, sent } = await open(['admin'])
  const amount = screen.getByLabelText('Amount from which a receipt is needed')
  expect(amount).toHaveValue('20')
  await user.clear(amount)
  await user.type(amount, '50.50')
  await user.click(rule('Late expense').getByRole('radio', { name: 'Off' }))
  await user.click(rule('Probable duplicate').getByRole('radio', { name: 'Warns' }))
  expect(screen.getByText('Your changes to the rules are not saved yet.')).toBeInTheDocument()
  expect(sent()).toEqual([])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument())
  expect(sent()).toEqual([
    { key: `PATCH /api/rules/${idOf(11)}`, body: { amount: 5050, expectedAmount: 2000, expectedLevel: 'warn' } },
    { key: `DELETE /api/rules/${idOf(12)}`, body: undefined },
    { key: `PATCH /api/rules/${idOf(13)}`, body: { level: 'warn', expectedLevel: 'block' } },
  ])
  // A rule that is off can be put back.
  await user.click(rule('Late expense').getByRole('radio', { name: 'Blocks' }))
  await user.clear(screen.getByLabelText('Days before an expense is late'))
  await user.type(screen.getByLabelText('Days before an expense is late'), '30')
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() =>
    expect(sent().at(-1)).toEqual({
      key: 'POST /api/rules',
      body: { id: expect.any(String), kind: 'max-delay', days: 30, level: 'block' },
    }),
  )
})

const sure = () => within(screen.getByRole('dialog', { name: 'Is this what you want?' }))

test('a delay of a few days that blocks asks once more, with what will happen', async () => {
  const { user, sent } = await open(['admin'])
  const days = screen.getByLabelText('Days before an expense is late')
  await user.clear(days)
  await user.type(days, '6')
  // One that only warns stops nobody.
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(sent()).toHaveLength(1))
  await user.click(rule('Late expense').getByRole('radio', { name: 'Blocks' }))
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(sure().getByText(/^Nobody can send an expense any more once it is older than 6 days/)).toBeInTheDocument()
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(sure().getByRole('button', { name: 'Go back' }))
  expect(sent()).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Save rules' })).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await user.click(sure().getByRole('button', { name: 'Save all the same' }))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[1]?.body).toEqual({ level: 'block', expectedDays: 6, expectedLevel: 'warn' })
  // What is there already is not asked about with every other change.
  await user.click(rule('Probable duplicate').getByRole('radio', { name: 'Warns' }))
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(sent()).toHaveLength(3))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a rule that somebody else changed meanwhile is not overwritten, and both values are said', async () => {
  const company = acme()
  let isFirst = true
  const { user, sent } = await open(['admin'], company, {
    [`PATCH /api/rules/${idOf(12)}`]: (body: { days: number }) => {
      const [, late, duplicate] = company.rules
      if (!isFirst) return json(Object.assign(late ?? {}, { days: body.days }))
      isFirst = false
      Object.assign(late ?? {}, { days: 45, level: 'block' })
      // A colleague changed another one too, which this administrator did not touch.
      Object.assign(duplicate ?? {}, { level: 'warn' })
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  const days = screen.getByLabelText('Days before an expense is late')
  await user.clear(days)
  await user.type(days, '30')
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  const alert = await within(screen.getByRole('main')).findByRole('alert')
  expect(alert).toHaveTextContent(
    'Late expense: Someone else changed this meanwhile. It is now: 45 days, Blocks. You chose: 30 days, Blocks.',
  )
  expect(days).toHaveValue('30')
  expect(rule('Probable duplicate').getByRole('radio', { name: 'Warns' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument())
  expect(sent()).toEqual([
    { key: `PATCH /api/rules/${idOf(12)}`, body: { days: 30, expectedDays: 60, expectedLevel: 'warn' } },
    { key: `PATCH /api/rules/${idOf(12)}`, body: { days: 30, expectedDays: 45, expectedLevel: 'block' } },
  ])
})

test.each([
  {
    name: 'Missing receipt',
    field: 'Amount from which a receipt is needed',
    typed: '50',
    index: 0,
    yours: 'CHF 50, Warns',
    seen: { amount: 5000, expectedAmount: 2000, expectedLevel: 'warn' },
    again: { kind: 'receipt-required', amount: 5000, level: 'warn' },
  },
  {
    name: 'Late expense',
    field: 'Days before an expense is late',
    typed: '30',
    index: 1,
    yours: '30 days, Warns',
    seen: { days: 30, expectedDays: 60, expectedLevel: 'warn' },
    again: { kind: 'max-delay', days: 30, level: 'warn' },
  },
])('a number changed on a rule that a colleague removed is not lost: $name', async (one) => {
  const company = acme()
  const key = `PATCH /api/rules/${company.rules[one.index]?.id}`
  let failures = 1
  const { user, sent } = await open(['admin'], company, {
    [key]: () => {
      company.rules.splice(one.index, 1)
      return json({ code: 'NOT_FOUND' }, 404)
    },
    'POST /api/rules': (body: object) => {
      if (failures > 0) {
        failures -= 1
        return json({ code: 'UNKNOWN' }, 502)
      }
      company.rules.push({ categoryId: null, amount: null, days: null, currency: 'CHF', ...body } as never)
      return json({}, 201)
    },
  })
  const number = screen.getByLabelText(one.field)
  await user.clear(number)
  await user.type(number, one.typed)
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  const alert = () => within(screen.getByRole('main')).findByRole('alert')
  expect(await alert()).toHaveTextContent(
    `${one.name}: Someone else changed this meanwhile. It is now: Off. You chose: ${one.yours}.`,
  )
  expect(number).toHaveValue(one.typed)
  expect(rule(one.name).getByRole('radio', { name: 'Warns' })).toBeChecked()

  // To leave it off is a choice too, and nothing is left to save then.
  await user.click(rule(one.name).getByRole('radio', { name: 'Off' }))
  expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument()
  await user.click(rule(one.name).getByRole('radio', { name: 'Warns' }))

  // Another failure loses nothing of it either.
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(await alert()).not.toHaveTextContent('Someone else')
  expect(rule(one.name).getByRole('radio', { name: 'Warns' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument())
  const again = { key: 'POST /api/rules', body: { id: expect.any(String), ...one.again } }
  expect(sent()).toEqual([{ key, body: one.seen }, again, again])
  expect(within(screen.getByRole('main')).queryByRole('alert')).not.toBeInTheDocument()
})

test('a level chosen for a rule that a colleague removed keeps the number that was seen with it', async () => {
  const company = acme()
  const { user, sent } = await open(['admin'], company, {
    [`PATCH /api/rules/${idOf(11)}`]: () => {
      company.rules.splice(0, 1)
      return json({ code: 'NOT_FOUND' }, 404)
    },
  })
  await user.click(rule('Missing receipt').getByRole('radio', { name: 'Blocks' }))
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(
    'It is now: Off. You chose: CHF 20, Blocks.',
  )
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[1]?.body).toMatchObject({ kind: 'receipt-required', amount: 2000, level: 'block' })
})

test.each([
  { days: 45, isSaid: true },
  { days: 90, isSaid: false },
])('a rule that two people put on is said to be there, unless it is the same: $days days', async ({ days, isSaid }) => {
  const company = acme()
  const [late] = company.rules.splice(1, 1)
  const { user, sent } = await open(['admin'], company, {
    'POST /api/rules': () => {
      company.rules.push({ ...late, days, level: 'warn' } as never)
      return json({ code: 'RULE_EXISTS' }, 409)
    },
    [`PATCH /api/rules/${idOf(12)}`]: (body: { days: number }) =>
      json(Object.assign(company.rules.at(-1) ?? {}, { days: body.days })),
  })
  await user.click(rule('Late expense').getByRole('radio', { name: 'Warns' }))
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  if (!isSaid) {
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument())
    return expect(within(screen.getByRole('main')).queryByRole('alert')).not.toBeInTheDocument()
  }
  expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(
    'It is now: 45 days, Warns. You chose: 90 days, Warns.',
  )
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[1]?.body).toEqual({ days: 90, expectedDays: 45, expectedLevel: 'warn' })
})

test('what cannot be a rule is not sent', async () => {
  const { user, sent } = await open(['admin'])
  const days = screen.getByLabelText('Days before an expense is late')
  await user.clear(days)
  await user.type(days, '400')
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(days).toHaveAccessibleDescription('Enter a number of days from 1 to 366.')
  expect(sent()).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Discard' }))
  expect(screen.getByLabelText('Days before an expense is late')).toHaveValue('60')
})

test('a rule that was refused stays unsaved, and those that were saved do not go again', async () => {
  let refuses = true
  const company = acme()
  const { user, sent } = await open(['admin'], company, {
    [`PATCH /api/rules/${idOf(13)}`]: () =>
      refuses ? json({ code: 'UNKNOWN' }, 502) : json(Object.assign(company.rules[2] ?? {}, { level: 'warn' })),
  })
  await user.click(rule('Missing receipt').getByRole('radio', { name: 'Blocks' }))
  await user.click(rule('Probable duplicate').getByRole('radio', { name: 'Warns' }))
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent('Probable duplicate')
  refuses = false
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument())
  expect(sent().map(({ key }) => key)).toEqual([
    `PATCH /api/rules/${idOf(11)}`,
    `PATCH /api/rules/${idOf(13)}`,
    `PATCH /api/rules/${idOf(13)}`,
  ])
})

test('an accountant reads the rules, and cannot change them', async () => {
  await open(['accountant'])
  expect(screen.getByText('An administrator sets these rules.')).toBeInTheDocument()
  expect(screen.getByText(/An expense above CHF 20 needs a receipt/)).toBeInTheDocument()
  const page = within(screen.getByRole('main'))
  expect(page.queryByRole('radio')).not.toBeInTheDocument()
  expect(page.queryByRole('textbox')).not.toBeInTheDocument()
  expect(page.queryByRole('button', { name: /^Change/ })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a rule is one line, and what else is to be known about it opens under it', async () => {
  const { user } = await open(['admin'])
  const more = screen.getByRole('button', { name: 'More: Missing receipt' })
  expect(more).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(/Trips by car never need a receipt/)).not.toBeInTheDocument()
  await user.click(more)
  expect(more).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(/Trips by car never need a receipt/)).toBeVisible()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(more)
  expect(screen.queryByText(/Trips by car never need a receipt/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'More: Probable duplicate' }))
  expect(screen.getByText(/the same date, amount and merchant/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'More: Late expense' })).not.toBeInTheDocument()
})

const PART = 'What Reimbear knows about your country'
/** The line of a topic in that part. */
const topic = (name: string) => {
  const line = within(screen.getByRole('region', { name: PART }))
    .getByRole('heading', { level: 3, name })
    .closest('li')
  if (line === null) throw new Error(`${name} is not on a line`)
  return line
}
const linkIn = (name: string, text: string) => within(topic(name)).getByRole('link', { name: text })

/** Kenya, for which there are no rules, and where nobody has entered anything yet. */
function inKenya(taxMode: 'printed' | 'rates' = 'printed') {
  const company = acme()
  Object.assign(company.settings, {
    ...{ country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi', taxMode, retentionYears: null },
    countryRules: { checked: false, retentionYears: null, sources: [] },
  })
  company.vatRates = { country: null, own: [], ownOnOtherDays: [] }
  company.mileage.country.options = []
  return company
}

test('what comes from us stands on a line for each topic, with its source and who checked it', async () => {
  await open(['admin'])
  expect(screen.getByText('Switzerland, CHF')).toBeInTheDocument()
  expect(screen.getByText('Not checked yet')).toBeInTheDocument()
  expect(screen.getByText(/^No local accountant has checked these rules yet/)).toBeInTheDocument()
  expect(await screen.findByText('8.1%')).toBeInTheDocument()
  expect(topic('Taxes')).toHaveTextContent(/2\.6%.*From Reimbear$/)
  expect(linkIn('Taxes', 'Open the tax rates')).toHaveAttribute('href', '/settings/accounting#vat-rates')
  expect(within(topic('Taxes')).getByRole('link', { name: /tax\.example.*vat/ })).toHaveAttribute(
    'href',
    'https://tax.example/vat',
  )
  await waitFor(() => expect(topic('Mileage')).toHaveTextContent('The official rates of the country.'))
  expect(linkIn('Mileage', 'Open the mileage rates')).toHaveAttribute('href', '/settings/mileage')
  expect(within(topic('Mileage')).getByRole('link', { name: /tax\.example.*mileage/ })).toBeInTheDocument()
  expect(topic('Keeping receipts')).toHaveTextContent(/could not confirm what the law asks for.*at least 10 years/)
  expect(topic('Keeping receipts')).toHaveTextContent(/law\.example.*gives no certain value/)
  expect(topic('Bank files')).toHaveTextContent(/pain\.001, which banks take, in CHF/)
  expect(within(screen.getByRole('region', { name: PART })).queryByText('Missing')).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a period that the law was found to ask for is said as such, beside the longer one of the company', async () => {
  const company = acme()
  company.settings.retentionYears = 12
  const { sources } = company.settings.countryRules
  company.settings.countryRules.sources = sources.map((source) => ({ ...source, confirmed: true }))
  await open(['accountant'], company)
  expect(topic('Keeping receipts')).toHaveTextContent(
    /The law asks for at least 10 years\..*Your company keeps them for 12 years\./,
  )
})

test('where we have no rules, each line says what is missing and leads to where it is entered', async () => {
  await open(['admin'], inKenya('rates'))
  expect(screen.getByText('Kenya, KES')).toBeInTheDocument()
  // There is nothing that an accountant could have checked.
  expect(screen.queryByText('Not checked yet')).not.toBeInTheDocument()
  expect(screen.queryByText(/has checked these rules/)).not.toBeInTheDocument()
  expect(screen.getByText(/^Reimbear has no rules of its own for this country\./)).toBeInTheDocument()
  await waitFor(() => expect(topic('Taxes')).toHaveTextContent(/nobody has entered its rates yet.*Missing$/))
  expect(linkIn('Taxes', 'Open the tax rates')).toHaveAttribute('href', '/settings/accounting#vat-rates')
  await waitFor(() => expect(topic('Mileage')).toHaveTextContent(/Nobody has set a rate yet\..*Missing$/))
  expect(linkIn('Mileage', 'Open the mileage rates')).toHaveAttribute('href', '/settings/mileage')
  expect(topic('Keeping receipts')).toHaveTextContent(/Nobody has entered how long\..*Missing$/)
  await userEvent.click(linkIn('Keeping receipts', 'Go to the period'))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'How long receipts are kept' })).toHaveFocus())
  expect(topic('Bank files')).toHaveTextContent(/No file for your bank\. You get a list to type from/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('where we have no rules, what the company entered is said to be its own', async () => {
  const company = inKenya('rates')
  company.vatRates.own = [{ id: idOf(31), label: 'VAT', rate: 1600, from: '2026-01-01', until: null }]
  company.mileage.rates = [ownRate(41, {})]
  company.settings.retentionYears = 1
  await open(['accountant'], company)
  await waitFor(() => expect(topic('Taxes')).toHaveTextContent(/entered these rates: 16%\..*Your company$/))
  await waitFor(() => expect(topic('Mileage')).toHaveTextContent(/Your company set its own rates\..*Your company$/))
  expect(topic('Keeping receipts')).toHaveTextContent(/keeps them for 1 year\..*Your company$/)
  expect(screen.getByText('1 year, counted from the end of the year in which they were sent.')).toBeInTheDocument()
})

test('a company that keeps its taxes as printed misses no rates, and one in euros outside the 28 has no file', async () => {
  const company = inKenya()
  Object.assign(company.settings, { country: 'MC', currency: 'EUR' })
  await open(['admin'], company)
  expect(topic('Taxes')).toHaveTextContent(/^TaxesKept as each receipt prints them, and part of the cost\./)
  expect(topic('Taxes')).not.toHaveTextContent('Missing')
  expect(topic('Bank files')).toHaveTextContent('No file for your bank.')
})

test('in a country without rules, the page says what is not known, and takes any period', async () => {
  const company = inKenya()
  const { user, sent } = await open(['admin'], company)
  expect(await screen.findByText('Kenya, KES')).toBeInTheDocument()
  expect(screen.getByText(/^Nothing is erased until you enter/)).toBeInTheDocument()
  expect(screen.getByText(/^Reimbear has no rules for your country\./)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  expect(years).toHaveValue('')
  expect(years).toHaveAccessibleDescription(/one year more if your books close on another day, and one more if the law/)
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  expect(years).toHaveAccessibleDescription(/Enter a whole number from 1 to 30\./)
  await user.type(years, '7')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(sent()).toEqual([{ key: 'PATCH /api/accounting-settings', body: { retentionYears: 7 } }]))
  expect(await screen.findByText('Saved. Receipts are kept for 7 years.')).toBeInTheDocument()
})

test('receipts are not kept for less than the country asks, which the page and the dialog say', async () => {
  const { user, sent } = await open(['admin'])
  expect(screen.getByText(/^The minimum for your country is 10 years\./)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  expect(years).toHaveAccessibleDescription(/^At least 10 for your country\./)
  await user.clear(years)
  await user.type(years, '5')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  expect(years).toHaveAccessibleDescription(/Enter a whole number from 10 to 30\./)
  expect(sent()).toEqual([])
})

test('a shorter period is said to leave the receipts that are here as they are', async () => {
  const company = acme()
  company.settings.retentionYears = 30
  const { user } = await open(['admin'], company)
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  expect(years).toHaveAccessibleDescription(/A shorter one counts only for receipts sent from now on/)
  await user.clear(years)
  await user.type(years, '12')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/Those already sent keep the longer period\.$/, { selector: 'p' })).toBeInTheDocument()
  expect(screen.getByText(/^12 years, counted/)).toBeInTheDocument()
})

test('a period that the server finds too short stays in its field', async () => {
  const { user, sent } = await open(['admin'], acme(), {
    'PATCH /api/accounting-settings': () => json({ code: 'RETENTION_TOO_SHORT' }, 422),
  })
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  await user.clear(years)
  await user.type(years, '11')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(years).toHaveAccessibleDescription(/Receipts have to be kept longer than this/))
  expect(sent()).toEqual([{ key: 'PATCH /api/accounting-settings', body: { retentionYears: 11 } }])
})

test('an address that names the period of the receipts leads to it', async () => {
  signInTo(acme(), ['admin'])
  renderApp('/settings/rules#retention')
  await waitFor(() => expect(screen.getByRole('heading', { name: 'How long receipts are kept' })).toHaveFocus())
})

test('in dinars, an amount that can mean two is asked about before anything is saved', async () => {
  const company = acme()
  Object.assign(company.settings, { currency: 'KWD' })
  // The page writes it as 12.500, and leaves no doubt about that.
  Object.assign(company.rules[0] ?? {}, { amount: 12_500, currency: 'KWD' })
  const { user, sent } = await open(['admin'], company)
  const amount = screen.getByLabelText('Amount from which a receipt is needed')
  const question = () => screen.queryByRole('group', { name: 'Which amount do you mean?' })
  expect(amount).toHaveValue('12.500')
  expect(question()).not.toBeInTheDocument()
  await user.click(rule('Probable duplicate').getByRole('radio', { name: 'Warns' }))

  await user.clear(amount)
  await user.type(amount, '1,284')
  expect(question()).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(amount).toHaveAccessibleDescription(/“1,284” can be read as two amounts/)
  expect(sent()).toEqual([])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  await user.click(screen.getByRole('button', { name: /^KWD\s1\.284$/ }))
  expect(amount).toHaveFocus()
  expect(amount).toHaveValue('1.284')
  expect(question()).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[0]?.body).toEqual({ amount: 1_284, expectedAmount: 12_500, expectedLevel: 'warn' })
})
