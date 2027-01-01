import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, type Company, idOf, signInTo } from '../configure/fakeCompany.ts'

async function open(roles: Role[], company: Company = acme(), answers = {}) {
  const user = userEvent.setup()
  const signedIn = signInTo(company, roles, answers)
  renderApp('/settings/categories')
  await screen.findByRole('table', { name: 'Categories' })
  return { user, ...signedIn }
}
const row = (name: string) => screen.getByRole('row', { name: new RegExp(`^${name}`) })
const dialog = () => within(screen.getByRole('dialog'))
const textOf = (element: Element) => element.textContent?.replaceAll('\u00a0', ' ')

test('each category stands on one row, with its account and its limit', async () => {
  const company = acme()
  Object.assign(company.categories[1] ?? {}, { account: null, accountName: null })
  await open(['admin'], company)
  expect(textOf(row('Meals'))).toContain('5821 Meals')
  expect(textOf(row('Meals'))).toContain('CHF 30.00 per expense')
  expect(textOf(row('Meals'))).toContain('Warns')
  expect(textOf(row('Hotels'))).toContain('No account yet')
  expect(textOf(row('Hotels'))).toContain('No limit')
  // Said before a review stops at it.
  expect(screen.getByText('Categories without an account: 1')).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('an administrator adds a category with a limit', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Add a category' }))
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(dialog().getByLabelText('Name')).toHaveAccessibleDescription('Enter the name of the category.')
  expect(sent()).toEqual([])
  await user.type(dialog().getByLabelText('Name'), 'Trade fairs')
  await user.selectOptions(dialog().getByLabelText('Kind of receipt'), 'Fee')
  await user.type(dialog().getByLabelText(/^Limit for one expense/), '200')
  await user.click(dialog().getByRole('radio', { name: 'Blocks' }))
  await user.click(dialog().getByRole('switch', { name: 'Ask who was there' }))
  await user.type(dialog().getByLabelText(/^Expense account/), '6640')
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Save' }))

  expect(await screen.findByRole('row', { name: /^Trade fairs/ })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  const [added, limited] = sent()
  const [{ id }] = sent().map(({ body }) => body) as [{ id: string }]
  expect(added).toEqual({
    key: 'POST /api/categories',
    body: { id, name: 'Trade fairs', kind: 'fee', needsAttendees: true, account: '6640' },
  })
  expect(limited).toEqual({
    key: 'POST /api/rules',
    body: { id: expect.any(String), kind: 'limit', categoryId: id, amount: 20_000, level: 'block' },
  })
})

test('only what was changed is sent, and an emptied limit is taken away', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  const name = dialog().getByLabelText('Name')
  await user.clear(name)
  await user.type(name, 'Restaurants')
  await user.clear(dialog().getByLabelText(/^Limit for one expense/))
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Category saved: Restaurants.', { selector: 'p' })).toBeInTheDocument()
  expect(sent()).toEqual([
    { key: `PATCH /api/categories/${idOf(1)}`, body: { name: 'Restaurants' } },
    { key: `DELETE /api/rules/${idOf(14)}`, body: undefined },
  ])
})

test('a limit of 0 that blocks asks once more, because nobody could send the category', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  const form = within(screen.getByRole('dialog', { name: 'Change: Meals' }))
  const limit = form.getByLabelText(/^Limit for one expense/)
  await user.clear(limit)
  await user.type(limit, '0')
  await user.click(form.getByRole('radio', { name: 'Blocks' }))
  await user.click(form.getByRole('button', { name: 'Save' }))
  const sure = () => within(screen.getByRole('dialog', { name: 'Is this what you want?' }))
  expect(sure().getByText(/^Nobody can send an expense of the category Meals any more/)).toBeInTheDocument()
  expect(sent()).toEqual([])
  await user.click(sure().getByRole('button', { name: 'Go back' }))
  expect(form.getByRole('button', { name: 'Save' })).toHaveFocus()
  await user.click(form.getByRole('button', { name: 'Save' }))
  await user.click(sure().getByRole('button', { name: 'Save all the same' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent()).toEqual([
    {
      key: `PATCH /api/rules/${idOf(14)}`,
      body: { amount: 0, level: 'block', expectedAmount: 3000, expectedLevel: 'warn' },
    },
  ])
})

test('a limit that somebody else changed meanwhile is not overwritten, and both values are said', async () => {
  const company = acme()
  let isFirst = true
  const { user, sent } = await open(['admin'], company, {
    [`PATCH /api/rules/${idOf(14)}`]: () => {
      if (!isFirst) return json(Object.assign(company.rules[3] ?? {}, { amount: 5000 }))
      isFirst = false
      Object.assign(company.rules[3] ?? {}, { amount: 4000 })
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  const limit = dialog().getByLabelText(/^Limit for one expense/)
  await user.clear(limit)
  await user.type(limit, '50')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(await dialog().findByText(/^Someone else changed this meanwhile/)).toHaveTextContent(
    /It is now: CHF.40\.00, Warns\. You chose: CHF.50\.00, Warns\./,
  )
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent().map(({ body }) => body)).toEqual([
    { amount: 5000, expectedAmount: 3000, expectedLevel: 'warn' },
    { amount: 5000, expectedAmount: 4000, expectedLevel: 'warn' },
  ])
})

test('a limit that cannot be read is never taken for no limit', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  const limit = dialog().getByLabelText(/^Limit for one expense/)
  await user.clear(limit)
  await user.type(limit, 'thirty')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(dialog().getByText(/Correct it, or leave the field empty for no limit/)).toBeInTheDocument()
  expect(sent()).toEqual([])
})

test('a name that is taken is said at its field, and nothing typed is lost', async () => {
  const { user } = await open(['admin'], acme(), {
    [`PATCH /api/categories/${idOf(1)}`]: () => json({ code: 'NAME_TAKEN' }, 409),
  })
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  const name = dialog().getByLabelText('Name')
  await user.clear(name)
  await user.type(name, 'Hotels')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(name).toHaveAccessibleDescription('Your company already uses this name. Choose another one.'),
  )
  expect(name).toHaveValue('Hotels')
  expect(name).toHaveFocus()
})

test('a category whose limit was refused says that it is saved without it, and is not added twice', async () => {
  let refuses = true
  const company = acme()
  const { user, sent } = await open(['admin'], company, {
    'POST /api/rules': (body: { id: string }) =>
      refuses ? json({ code: 'INVALID_REQUEST' }, 400) : json({ id: body.id }, 201),
  })
  await user.click(screen.getByRole('button', { name: 'Add a category' }))
  await user.type(dialog().getByLabelText('Name'), 'Phone')
  await user.type(dialog().getByLabelText(/^Limit for one expense/), '60')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(await dialog().findByText('The category is saved, but its limit is not.')).toBeInTheDocument()
  refuses = false
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent().map(({ key }) => key)).toEqual(['POST /api/categories', 'POST /api/rules', 'POST /api/rules'])
})

test('an accountant changes the accounts, and nothing else', async () => {
  const { user, sent } = await open(['accountant'])
  expect(screen.queryByRole('button', { name: 'Add a category' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Archive: Meals' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add a project' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Change: Nordwind' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  expect(dialog().queryByLabelText('Name')).not.toBeInTheDocument()
  const account = dialog().getByLabelText(/^Expense account/)
  await user.clear(account)
  await user.type(account, '6640')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(textOf(row('Meals'))).toContain('6640'))
  expect(sent()).toEqual([{ key: `PATCH /api/categories/${idOf(1)}`, body: { account: '6640' } }])
})

test('an account in use is not left empty here either', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Change: Hotels' }))
  const account = dialog().getByLabelText(/^Expense account/)
  await user.clear(account)
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(account).toHaveAccessibleDescription(/already in use: you can replace it, but not leave it empty/)
  expect(sent()).toEqual([])
})

test('an account that is not valid in France is named in the dialog and in the list', async () => {
  const company = acme()
  Object.assign(company.settings, { country: 'FR', currency: 'EUR' })
  for (const category of company.categories) Object.assign(category, { account: '625700', vatAccount: '445660' })
  const { user } = await open(['accountant'], company)
  expect(screen.queryByText('Account not valid in France')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  const account = dialog().getByLabelText(/^Expense account/)
  await user.clear(account)
  await user.type(account, '62')
  expect(dialog().getByText(/^62: in France, an account number starts with three digits/)).toBeInTheDocument()
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(row('Meals')).toHaveTextContent('Account not valid in France'))
  expect(row('Hotels')).not.toHaveTextContent('Account not valid in France')
})

test('a VAT account that is missing while VAT is claimed back is named in the dialog and in the list', async () => {
  const company = acme()
  Object.assign(company.categories[0] ?? {}, { vatAccountName: null })
  const { user } = await open(['accountant'], company)
  expect(row('Meals')).toHaveTextContent('VAT account missing')
  expect(row('Hotels')).not.toHaveTextContent('VAT account missing')
  await user.click(screen.getByRole('button', { name: 'Change: Meals' }))
  expect(dialog().getByText(/^VAT is claimed back, but the VAT account or its name is empty/)).toBeInTheDocument()
  const share = dialog().getByLabelText('VAT you claim back, in percent')
  await user.clear(share)
  await user.type(share, '0')
  expect(dialog().queryByText(/^VAT is claimed back/)).not.toBeInTheDocument()
})

test('a company that claims no VAT back needs no account for it', async () => {
  const company = acme()
  company.settings.vatRegistered = false
  Object.assign(company.categories[0] ?? {}, { vatAccount: null, vatAccountName: null })
  await open(['accountant'], company)
  expect(screen.queryByText('VAT account missing')).not.toBeInTheDocument()
})

test('an archived category without an account is counted, and an accountant gives it one', async () => {
  const company = acme()
  Object.assign(company.categories[1] ?? {}, { archived: true, account: null, accountName: null })
  const { user, sent } = await open(['accountant'], company)
  expect(screen.getByText('Categories without an account: 1')).toBeInTheDocument()
  expect(row('Hotels')).toHaveTextContent('No account yet')
  expect(screen.queryByRole('button', { name: 'Use again: Hotels' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: Hotels' }))
  await user.type(dialog().getByLabelText(/^Expense account/), '5822')
  await user.type(dialog().getByLabelText(/^Name of the expense account/), 'Hotels')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(row('Hotels')).toHaveTextContent('5822 Hotels'))
  expect(sent()).toEqual([
    { key: `PATCH /api/categories/${idOf(2)}`, body: { account: '5822', accountName: 'Hotels' } },
  ])
})

test('an administrator changes only the accounts of an archived category', async () => {
  const company = acme()
  Object.assign(company.categories[1] ?? {}, { archived: true })
  const { user } = await open(['admin'], company)
  await user.click(within(screen.getByRole('region', { name: 'Categories' })).getByText('Archived (1)'))
  await user.click(screen.getByRole('button', { name: 'Change: Hotels' }))
  expect(dialog().getByLabelText(/^Expense account/)).toHaveValue('5822')
  expect(dialog().queryByLabelText('Name')).not.toBeInTheDocument()
})

test('an archived category leaves the list, and can be used again', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Archive: Hotels' }))
  await user.click(await within(screen.getByRole('region', { name: 'Categories' })).findByText('Archived (1)'))
  await user.click(screen.getByRole('button', { name: 'Use again: Hotels' }))
  expect(await screen.findByRole('button', { name: 'Archive: Hotels' })).toBeInTheDocument()
  expect(sent().map(({ body }) => body)).toEqual([{ archived: true }, { archived: false }])
})

test('an administrator adds a project, and a name that is taken is refused', async () => {
  let taken = true
  const company = acme()
  const { user, sent } = await open(['admin'], company, {
    'POST /api/projects': (body: { id: string; name: string; code: string }) => {
      if (taken) return json({ code: 'NAME_TAKEN' }, 409)
      company.projects.push({ archived: false, ...body })
      return json({ id: body.id }, 201)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Add a project' }))
  await user.type(dialog().getByLabelText('Name'), 'Nordwind')
  await user.type(dialog().getByLabelText(/^Code/), 'OS-26')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(dialog().getByLabelText('Name')).toHaveAccessibleDescription(
      'Your company already uses this name. Choose another one.',
    ),
  )
  taken = false
  await user.clear(dialog().getByLabelText('Name'))
  await user.type(dialog().getByLabelText('Name'), 'Osaka')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('row', { name: /^Osaka OS-26/ })).toBeInTheDocument()
  // The same id: a lost answer never makes two projects.
  const ids = sent().map(({ body }) => (body as { id: string }).id)
  expect(ids[0]).toBe(ids[1])
})

test('a failure to load says so, and asks again', async () => {
  let up = false
  const company = acme()
  signInTo(company, ['admin'], {
    'GET /api/categories': () => (up ? json({ categories: company.categories }) : json({ code: 'RATE_LIMITED' }, 429)),
  })
  renderApp('/settings/categories')
  const again = await screen.findByRole('button', { name: 'Try again' })
  up = true
  await userEvent.click(again)
  expect(await screen.findByRole('table', { name: 'Categories' })).toBeInTheDocument()
})

test('in dinars, a limit that can mean two amounts is asked about, and nothing is saved before the answer', async () => {
  const company = acme()
  Object.assign(company.settings, { currency: 'KWD' })
  const { user, sent } = await open(['admin'], company)
  await user.click(screen.getByRole('button', { name: 'Add a category' }))
  await user.type(dialog().getByLabelText('Name'), 'Trade fairs')
  const limit = dialog().getByLabelText(/^Limit for one expense/)
  await user.type(limit, '1,284')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(limit).toHaveAccessibleDescription(/“1,284” can be read as two amounts/)
  expect(sent()).toEqual([])
  await user.click(dialog().getByRole('button', { name: /^KWD\s1,284\.000$/ }))
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(sent().at(-1)?.body).toMatchObject({ kind: 'limit', amount: 1_284_000 }))
})
