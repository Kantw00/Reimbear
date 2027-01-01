import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, signInTo } from '../configure/fakeCompany.ts'

/** A company in Japan, which Reimbear has no rules for. */
function inJapan(taxMode: 'printed' | 'rates') {
  const company = acme()
  const place = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo', taxMode } as const
  Object.assign(company.settings, place, { countryRules: { checked: false, retentionYears: null, sources: [] } })
  company.vatRates = { country: null, own: [], ownOnOtherDays: [] }
  for (const category of company.categories) Object.assign(category, { vatRecoveryPercent: 0, vatAccount: null })
  return company
}

async function open(company: ReturnType<typeof acme>, roles: Role[] = ['accountant'], answers = {}) {
  const user = userEvent.setup()
  const { country, currency, timeZone } = company.settings
  const current = { country, currency, timeZone, taxMode: company.settings.taxMode }
  const signedIn = signInTo(company, roles, { 'GET /api/companies/current': () => json(current), ...answers })
  renderApp('/settings/accounting')
  await screen.findByRole('heading', { name: 'Accounts of the categories' })
  return { user, ...signedIn }
}
const button = (name: string) => screen.getByRole('button', { name })
const dialog = () => within(screen.getByRole('dialog'))

test('taxes as printed need no account, no share and no rate, and the file shows no rate', async () => {
  await open(inJapan('printed'))
  expect(screen.getByRole('heading', { name: 'How taxes are written down' })).toBeInTheDocument()
  expect(screen.getByText(/^As the receipt prints them, by name and amount\./)).toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Tax account' })).not.toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Share' })).not.toBeInTheDocument()
  expect(screen.queryByRole('checkbox', { name: 'The company claims tax back' })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Tax rates' })).not.toBeInTheDocument()
  const lines = screen.getByRole('region', { name: 'Lines of the file' }).textContent?.trim().split('\r\n')
  expect(lines).toHaveLength(3)
  expect(lines?.[1]).toMatch(/,5821,Meals,Meals,Ada,,,6250,,JPY$/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test.each([['accountant'], ['admin']] as const)(
  'an %s goes over to rates, once what follows was read',
  async (role) => {
    const { user, sent } = await open(inJapan('printed'), [role])
    await user.click(button('Enter taxes by rate'))
    const asked = within(screen.getByRole('dialog', { name: 'Enter taxes by rate from now on?' }))
    expect(asked.getByText(/What was sent already stays as it is\./)).toBeInTheDocument()
    expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
    expect(sent()).toEqual([])
    await user.click(asked.getByRole('button', { name: 'Enter taxes by rate' }))
    expect(await screen.findByText('Taxes are now entered by rate. Add your rates next.')).toBeInTheDocument()
    expect(sent()).toEqual([{ key: 'PATCH /api/accounting-settings', body: { taxMode: 'rates' } }])
    expect(screen.getByRole('heading', { name: 'How taxes are written down' })).toHaveFocus()
    expect(screen.getByRole('heading', { name: 'Tax rates' })).toBeInTheDocument()
    expect(screen.getByText(/^Reimbear has no rates for your country\./)).toBeInTheDocument()
    expect(screen.getByText(/Every share starts at 0/)).toBeInTheDocument()
    // The columns of the file keep their names.
    expect(screen.queryByText(/\bVAT\b/, { ignore: 'pre' })).not.toBeInTheDocument()
  },
)

test('the way back is refused with its reason while an expense has a rate', async () => {
  const refuses = { 'PATCH /api/accounting-settings': () => json({ code: 'RATES_IN_USE' }, 409) }
  const { user } = await open(inJapan('rates'), ['accountant'], refuses)
  await user.click(button('Keep taxes as printed'))
  await user.click(dialog().getByRole('button', { name: 'Keep taxes as printed' }))
  expect(await dialog().findByText(/^An expense already has a tax rate/)).toBeInTheDocument()
  await user.click(dialog().getByRole('button', { name: 'Cancel' }))
  expect(screen.getByText(/^By rate: one tax on each line/)).toBeInTheDocument()
})

test('a rate needs no name where there are no official ones, and can be up to 100%', async () => {
  const { user, sent } = await open(inJapan('rates'))
  await user.click(button('Add a rate'))
  expect(dialog().getByLabelText(/^Name/)).toHaveAccessibleDescription(/“Consumption tax”.*“Tax”/)
  await user.type(dialog().getByLabelText('Rate, in percent'), '101')
  await user.type(dialog().getByLabelText('First day'), '2019-10-01')
  await user.click(dialog().getByRole('button', { name: 'Add a rate' }))
  expect(dialog().getByLabelText('Rate, in percent')).toHaveAccessibleDescription('Enter a rate between 0 and 100.')
  await user.clear(dialog().getByLabelText('Rate, in percent'))
  await user.type(dialog().getByLabelText('Rate, in percent'), '40')
  await user.click(dialog().getByRole('button', { name: 'Add a rate' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent()).toEqual([
    {
      key: 'POST /api/vat-rates',
      body: { id: expect.any(String), rate: 4000, label: 'Tax', from: '2019-10-01' },
    },
  ])
})

test('a company in a country with rules is asked nothing', async () => {
  await open(acme())
  expect(await screen.findByText('8.1%')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'How taxes are written down' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'VAT rates' })).toBeInTheDocument()
})
