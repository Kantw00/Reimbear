import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, idOf, signInTo } from '../configure/fakeCompany.ts'

async function open(roles: Role[], company = acme(), answers = {}) {
  const user = userEvent.setup()
  const signedIn = signInTo(company, roles, answers)
  renderApp('/settings/accounting')
  await screen.findByRole('heading', { name: 'Accounts of the categories' })
  await screen.findByText('8.1%')
  return { user, ...signedIn }
}
const save = () => screen.getByRole('button', { name: 'Save settings' })
const lines = () => screen.getByRole('region', { name: 'Lines of the file' }).textContent?.trim().split('\r\n')
const dialog = () => within(screen.getByRole('dialog'))

async function retype(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.clear(field)
  if (text !== '') await user.type(field, text)
}

test('an accountant changes accounts and settings, and only what changed is sent', async () => {
  const { user, sent } = await open(['accountant'])
  expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument()
  await retype(user, screen.getByLabelText('Expense account of Meals'), '6640')
  await retype(user, screen.getByLabelText('Share of the VAT of Meals, in percent'), '80')
  await retype(user, screen.getByLabelText('Journal'), 'NDF')
  expect(sent()).toEqual([])
  // What a change reaches is said before it is saved.
  expect(screen.getByText(/count for every expense that is not reviewed yet, approved or not/)).toBeInTheDocument()
  expect(screen.getByText(/^These count from the next export/)).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(save())
  expect(
    await screen.findByText(/VAT of the categories count for what is not reviewed yet, the rest from the next export/),
  ).toBeInTheDocument()
  expect(sent()).toEqual([
    { key: 'PATCH /api/accounting-settings', body: { journal: 'NDF' } },
    { key: `PATCH /api/categories/${idOf(1)}`, body: { account: '6640', vatRecoveryPercent: 80 } },
  ])
  expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument()
})

test('an administrator reads the same page, and changes nothing', async () => {
  await open(['admin'])
  expect(screen.getByText(/belong to your accountant/)).toBeInTheDocument()
  const page = within(screen.getByRole('main'))
  for (const field of page.queryAllByRole('textbox')) {
    expect((field as HTMLInputElement).readOnly || (field as HTMLInputElement).disabled).toBe(true)
  }
  expect(page.queryByRole('button', { name: 'Add a rate' })).not.toBeInTheDocument()
  expect(page.queryByRole('button', { name: 'Choose the columns' })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('the preview is written with the settings of the page, before they are saved', async () => {
  const { user, sent } = await open(['accountant'])
  // A meal of 62.50 with 8.1% of VAT: 62.50 × 8.1 / 108.1 is 4.68.
  expect(lines()).toHaveLength(4)
  expect(lines()?.[0]).toBe(
    'Number;Journal;Date;Receipt date;Receipt;Account;Account name;Text;Employee;Project;VAT rate;Debit;Credit;Currency',
  )
  expect(lines()?.[1]).toMatch(/;5821;Meals;Meals;Ada;;8\.10;57\.82;;CHF$/)
  expect(lines()?.[2]).toMatch(/;1171;Input VAT;Meals;Ada;;8\.10;4\.68;;CHF$/)
  expect(lines()?.[3]).toMatch(/;2210;Owed to employees;Meals;Ada;;;;62\.50;CHF$/)

  await user.selectOptions(screen.getByLabelText('Start from the habits of'), 'France')
  await user.selectOptions(screen.getByLabelText('Amounts'), 'One column, with a sign')
  await user.click(screen.getByRole('button', { name: 'Choose the columns' }))
  await user.click(dialog().getByRole('checkbox', { name: 'Employee' }))
  await user.click(dialog().getByRole('button', { name: 'Show the preview' }))
  expect(lines()?.[0]).toBe(
    'Number;Journal;Date;Receipt date;Receipt;Account;Account name;Text;Project;VAT rate;Amount;Currency',
  )
  expect(lines()?.[3]).toMatch(/;2210;Owed to employees;Meals;;;-62,50;CHF$/)
  expect(sent()).toEqual([])
  await user.click(save())
  await waitFor(() => expect(sent()).toHaveLength(1))
  const [{ exportFormat }] = sent().map(({ body }) => body) as [{ exportFormat: { columns: { field: string }[] } }]
  expect(exportFormat).toMatchObject({ delimiter: ';', decimal: ',', amounts: 'signed', encoding: 'windows-1252' })
  expect(exportFormat.columns.map(({ field }) => field)).not.toContain('employeeName')
})

test('a company that is not set up reads what is missing before a review needs it', async () => {
  const company = acme()
  const nothing = { account: null, accountName: null, vatAccount: null, vatAccountName: null }
  for (const category of company.categories) Object.assign(category, nothing)
  Object.assign(company.settings, {
    employeesAccount: null,
    employeesAccountName: null,
    journal: null,
    journalName: null,
  })
  const { user, sent } = await open(['accountant'], company)
  expect(screen.getByText('Nothing can be exported yet')).toBeInTheDocument()
  expect(screen.getByText('Categories without an account: 2 of 2')).toBeInTheDocument()
  expect(screen.getAllByText('No account yet').length).toBeGreaterThan(0)
  await user.type(screen.getByLabelText('Expense account of Meals'), '5821')
  await user.type(screen.getByLabelText('Name of the expense account of Meals'), 'Meals with clients')
  await user.type(screen.getByLabelText('VAT account of Meals'), '1171')
  await user.type(screen.getByLabelText('Name of VAT account 1171'), 'Input VAT')
  await user.click(screen.getByRole('button', { name: 'Use 1171 for the other categories (1)' }))
  await user.click(save())
  expect(await screen.findByText(/^Saved, but nothing can be exported yet/)).toBeInTheDocument()
  expect(sent().map(({ body }) => body)).toEqual([
    { account: '5821', accountName: 'Meals with clients', vatAccount: '1171', vatAccountName: 'Input VAT' },
    { vatAccount: '1171', vatAccountName: 'Input VAT' },
  ])
})

test('a category that lacks the name of a shared VAT account is named, and gets it in one press', async () => {
  const company = acme()
  Object.assign(company.categories[1] ?? {}, { vatAccountName: null })
  const { user, sent } = await open(['accountant'], company)
  expect(screen.getByText(/^Hotels: VAT is claimed back/)).toBeInTheDocument()
  // Nobody changed anything yet.
  expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Use 1171 for the other categories (1)' }))
  expect(screen.queryByText('VAT account missing')).not.toBeInTheDocument()
  await user.click(save())
  await waitFor(() =>
    expect(sent()).toEqual([{ key: `PATCH /api/categories/${idOf(2)}`, body: { vatAccountName: 'Input VAT' } }]),
  )
})

test('an archived category without an account is counted, and gets one here', async () => {
  const company = acme()
  Object.assign(company.categories[0] ?? {}, { archived: true, account: null, accountName: null })
  const { user, sent } = await open(['accountant'], company)
  expect(screen.getByText('Categories without an account: 1 of 2')).toBeInTheDocument()
  const archived = screen.getByRole('table', { name: 'Accounts of the categories: Archived (1)' })
  // Open from the start, since something is missing there.
  expect(archived.closest('details')).toHaveAttribute('open')
  expect(within(archived).getAllByRole('row')).toHaveLength(2)
  // The example is one that people can still choose.
  expect(screen.getByLabelText('Example')).toHaveDisplayValue(/^Hotels/)
  await user.type(within(archived).getByLabelText('Expense account of Meals'), '5821')
  await user.type(within(archived).getByLabelText('Name of the expense account of Meals'), 'Meals')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(save())
  await waitFor(() =>
    expect(sent()).toEqual([
      { key: `PATCH /api/categories/${idOf(1)}`, body: { account: '5821', accountName: 'Meals' } },
    ]),
  )
  expect(screen.queryByText(/^Categories without an account/)).not.toBeInTheDocument()
})

test('an archived category that has its accounts stays folded', async () => {
  const company = acme()
  Object.assign(company.categories[1] ?? {}, { archived: true })
  await open(['accountant'], company)
  expect(screen.getByText('Archived (1)').closest('details')).not.toHaveAttribute('open')
  expect(screen.queryByText(/^Categories without an account/)).not.toBeInTheDocument()
})

test('an account in use cannot be left empty, nor a share be more than everything', async () => {
  const { user, sent } = await open(['accountant'])
  const account = screen.getByLabelText('Expense account of Hotels')
  await user.clear(account)
  await user.clear(screen.getByLabelText('Journal'))
  await retype(user, screen.getByLabelText('Share of the VAT of Meals, in percent'), '180')
  await user.click(save())
  expect(sent()).toEqual([])
  expect(account).toBeInvalid()
  expect(await screen.findByText(/Hotels: enter the number and the name of the account/)).toBeInTheDocument()
  expect(await screen.findByText(/Meals: enter a share from 0 to 100/)).toBeInTheDocument()
  expect(screen.getByLabelText('Journal')).toHaveAccessibleDescription(/no export starts without it/)
  await user.click(screen.getByRole('button', { name: 'Discard' }))
  expect(account).toHaveValue('5822')
  expect(screen.queryByText(/enter the number and the name of the account/)).not.toBeInTheDocument()
})

test('what was refused is named and stays on the page, and what was saved does not go again', async () => {
  let refuses = true
  const company = acme()
  const { user, sent } = await open(['accountant'], company, {
    [`PATCH /api/categories/${idOf(2)}`]: (body: object) =>
      refuses ? json({ code: 'INVALID_REQUEST' }, 400) : json(Object.assign(company.categories[1] ?? {}, body)),
  })
  await retype(user, screen.getByLabelText('Expense account of Meals'), '6640')
  await retype(user, screen.getByLabelText('Expense account of Hotels'), '6641')
  await user.click(save())
  expect(await screen.findByText(/Hotels: Some of what was entered cannot be accepted/)).toBeInTheDocument()
  expect(screen.getByLabelText('Expense account of Hotels')).toHaveValue('6641')
  refuses = false
  await user.click(save())
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument())
  expect(sent().map(({ key }) => key)).toEqual([
    `PATCH /api/categories/${idOf(1)}`,
    `PATCH /api/categories/${idOf(2)}`,
    `PATCH /api/categories/${idOf(2)}`,
  ])
})

test('a company adds a VAT rate of its own, and removes one', async () => {
  const company = acme()
  company.vatRates.own.push({ id: idOf(41), rate: 1000, label: 'Special', from: '2026-01-01', until: null })
  let exists = true
  const { user, sent } = await open(['accountant'], company, {
    'POST /api/vat-rates': (body: { id: string; until?: string }) => {
      if (exists) return json({ code: 'RATE_EXISTS' }, 409)
      company.vatRates.ownOnOtherDays.push({ until: null, ...body } as never)
      return json({ id: body.id }, 201)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Remove: Special' }))
  const removal = within(screen.getByRole('dialog', { name: 'Remove this VAT rate?' }))
  expect(removal.getByText(/^Special, 10%: nobody can choose it on a receipt any more/)).toBeInTheDocument()
  expect(sent()).toEqual([])
  await user.click(removal.getByRole('button', { name: 'Remove the rate' }))
  await waitFor(() => expect(screen.queryByText('Special')).not.toBeInTheDocument())
  await user.click(screen.getByRole('button', { name: 'Add a rate' }))
  await user.type(dialog().getByLabelText('Name'), 'Standard rate until 2023')
  await user.type(dialog().getByLabelText('Rate, in percent'), '77')
  await user.type(dialog().getByLabelText('First day'), '2018-01-01')
  await user.type(dialog().getByLabelText(/^Last day/), '2017-12-31')
  await user.click(dialog().getByRole('button', { name: 'Add a rate' }))
  expect(dialog().getByLabelText('Rate, in percent')).toHaveAccessibleDescription('Enter a rate between 0 and 30.')
  expect(dialog().getByLabelText(/^Last day/)).toHaveAccessibleDescription(/before the first one/)
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await retype(user, dialog().getByLabelText('Rate, in percent'), '7,7')
  await retype(user, dialog().getByLabelText(/^Last day/), '2023-12-31')
  await user.click(dialog().getByRole('button', { name: 'Add a rate' }))
  await waitFor(() =>
    expect(dialog().getByLabelText('Rate, in percent')).toHaveAccessibleDescription(/already has this rate/),
  )
  exists = false
  await user.click(dialog().getByRole('button', { name: 'Add a rate' }))
  const row = await screen.findByRole('row', { name: /^Standard rate until 2023/ })
  expect(row).toHaveTextContent('7.7%')
  expect(row).toHaveTextContent('1 January 2018 to 31 December 2023')
  expect(sent().at(-1)).toEqual({
    key: 'POST /api/vat-rates',
    body: {
      id: expect.any(String),
      rate: 770,
      label: 'Standard rate until 2023',
      from: '2018-01-01',
      until: '2023-12-31',
    },
  })
})

test('a VAT rate of its own that is an official one asks once more', async () => {
  const asked: string[] = []
  const { user, sent } = await open(['accountant'], acme(), {
    'GET /api/vat-rates': (_body: unknown, request: Request) => {
      const day = new URL(request.url).searchParams.get('day') ?? ''
      asked.push(day)
      // The rate of the day counts, and not that of today.
      const country = day < '2024-01-01' ? { standard: 770, reduced: [370, 250] } : { standard: 810, reduced: [260] }
      return json({ country, own: [], ownOnOtherDays: [] })
    },
  })
  const add = async (rate: string) => {
    await user.click(screen.getByRole('button', { name: 'Add a rate' }))
    const form = within(screen.getByRole('dialog', { name: 'Add a rate' }))
    await user.type(form.getByLabelText('Name'), 'Before')
    await user.type(form.getByLabelText('Rate, in percent'), rate)
    await user.type(form.getByLabelText('First day'), '2020-01-01')
    await user.click(form.getByRole('button', { name: 'Add a rate' }))
    return form
  }
  const form = await add('7.7')
  const sure = within(await screen.findByRole('dialog', { name: 'Is this what you want?' }))
  expect(asked).toContain('2020-01-01')
  expect(sure.getByText(/^7\.7% is already an official rate on 1 January 2020/)).toBeInTheDocument()
  await user.click(sure.getByRole('button', { name: 'Go back' }))
  expect(sent()).toEqual([])
  await user.click(form.getByRole('button', { name: 'Cancel' }))
  await add('8.1')
  await waitFor(() => expect(sent()).toHaveLength(1))
})

test('a company in France has the FEC, its SIREN, and accounts of three digits', async () => {
  const company = acme()
  Object.assign(company.settings, { country: 'FR', currency: 'EUR', employeesAccount: '421000' })
  Object.assign(company.categories[0] ?? {}, { account: '625700', vatAccount: '445660' })
  Object.assign(company.categories[1] ?? {}, { account: '62', vatAccount: '445660' })
  const { user, sent } = await open(['accountant'], company)
  expect(screen.getByText('Account not valid in France')).toBeInTheDocument()
  expect(lines()?.[0]?.split('\t')).toHaveLength(18)
  expect(lines()?.[1]).toContain('625700')
  await user.selectOptions(screen.getByLabelText('Example'), screen.getByRole('option', { name: /^Hotels/ }))
  expect(screen.getByText(/once each account above starts with three digits/)).toBeInTheDocument()
  const siren = screen.getByLabelText(/^SIREN of the company/)
  await user.type(siren, '12345')
  await user.click(save())
  expect(siren).toHaveAccessibleDescription(/A SIREN has nine digits\./)
  expect(sent()).toEqual([])
  await retype(user, siren, '123 456 789')
  await user.click(save())
  await waitFor(() => expect(sent()).toEqual([{ key: 'PATCH /api/accounting-settings', body: { siren: '123456789' } }]))
  expect(await screen.findByText(/an account is still missing or not valid/, { selector: 'p' })).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'CSV' }))
  expect(screen.getByLabelText('Start from the habits of')).toHaveDisplayValue('France')
})

test('a company in France that counts in another currency has the CSV file alone', async () => {
  const company = acme()
  Object.assign(company.settings, { country: 'FR', currency: 'CHF', employeesAccount: '421000' })
  await open(['accountant'], company)
  expect(screen.getByLabelText('Start from the habits of')).toHaveDisplayValue('France')
  expect(screen.queryByRole('tab', { name: 'FEC' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/^SIREN of the company/)).not.toBeInTheDocument()
})

test('a company that is not registered for VAT claims none back', async () => {
  const { user } = await open(['accountant'])
  await user.click(screen.getByRole('checkbox', { name: /^The company claims VAT back/ }))
  expect(lines()).toHaveLength(3)
  expect(lines()?.[1]).toMatch(/;5821;Meals;Meals;Ada;;8\.10;62\.50;;CHF$/)
})

test('an address that names the VAT rates leads to them', async () => {
  signInTo(acme(), ['accountant'])
  renderApp('/settings/accounting#vat-rates')
  await waitFor(() => expect(screen.getByRole('heading', { name: 'VAT rates' })).toHaveFocus())
})
