import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { CompanyCountry } from '../../../i18n/locale.ts'
import { ForeignTaxes } from './ForeignTaxes.tsx'
import { taxesFile } from './foreignTaxesFile.ts'

const tax = (country: string, currency: string, label: string, rate: number | null, amount: number) => ({
  ...{ country, currency, currencyDigits: 2, label, rate, amount, expenses: 2, inUnion: country === 'DE' },
})
const TAXES = [
  tax('DE', 'EUR', 'MwSt', 700, 210),
  tax('DE', 'EUR', 'MwSt', 1900, 1192),
  { ...tax('JP', 'JPY', '内消費税', 1000, 8854), currencyDigits: 0 },
]

test('the taxes stand by country, in the money of the receipts, for the period that is chosen', async () => {
  const user = userEvent.setup()
  const asked: string[] = []
  mockApi({
    'GET /api/review/foreign-taxes': (_body, request) => {
      asked.push(new URL(request.url).search)
      return json({ taxes: asked.length === 1 ? TAXES : [] })
    },
  })
  render(<ForeignTaxes today={new Date('2026-05-10T12:00:00Z')} />)
  const germany = await screen.findByRole('table', { name: 'Germany, in EUR' })
  expect(within(germany).getByRole('row', { name: /19%/ })).toHaveTextContent(/MwSt.*19%.*2.*EUR.11\.92/)
  expect(within(germany).getByRole('row', { name: /^Total/ })).toHaveTextContent(/EUR.14\.02/)
  expect(screen.getByRole('table', { name: 'Japan, in JPY' })).toHaveTextContent(/JPY.8,854/)
  expect(screen.getByText(/asks for these through the tax office of its own country/)).toBeInTheDocument()
  expect(asked).toEqual(['?from=2026-01-01&to=2026-12-31'])
  expect(await axeViolations(document.body)).toEqual([])

  const period = screen.getByRole('combobox', { name: 'Period' })
  expect(
    within(period)
      .getAllByRole('option')
      .map(({ textContent }) => textContent),
  ).toEqual([
    ...['2026', '2025', 'April – June 2026', 'January – March 2026'],
    ...['October – December 2025', 'July – September 2025', 'April – June 2025', 'January – March 2025'],
  ])
  await user.selectOptions(period, 'January – March 2026')
  expect(await screen.findByText('No foreign tax in this period')).toBeInTheDocument()
  expect(asked.at(-1)).toBe('?from=2026-01-01&to=2026-03-31')
})

test('the list is a file that a spreadsheet opens without running anything', () => {
  const rows = [
    tax('DE', 'EUR', '=cmd("x")', 1900, 1192),
    { ...tax('JP', 'JPY', 'Tax', null, 8854), currencyDigits: 0 },
  ]
  expect(taxesFile(rows, ['Country', 'Currency', 'Tax', 'Rate in percent', 'Expenses', 'Amount'])).toBe(
    [
      '\ufeffCountry,Currency,Tax,Rate in percent,Expenses,Amount',
      `DE,EUR,"'=cmd(""x"")",19,2,11.92`,
      'JP,JPY,Tax,,2,8854',
      '',
    ].join('\r\n'),
  )
})

test('the list is saved under the name of its period', async () => {
  const user = userEvent.setup()
  mockApi({ 'GET /api/review/foreign-taxes': () => json({ taxes: TAXES }) })
  const names: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download)
  })
  render(<ForeignTaxes today={new Date('2026-05-10T12:00:00Z')} />)
  await user.click(await screen.findByRole('button', { name: 'Download the list' }))
  await vi.waitFor(() => expect(names).toEqual(['taxes-paid-2026.csv']))
})

test('the own country is one of them for a company that keeps its taxes as printed', async () => {
  const atHome = [tax('CA', 'CAD', 'TPS/GST', 500, 500), tax('CA', 'CAD', 'TVQ/QST', null, 998)]
  let taxes = atHome
  mockApi({ 'GET /api/review/foreign-taxes': () => json({ taxes }) })
  const page = () => (
    <CompanyCountry value="CA">
      <ForeignTaxes today={new Date('2026-05-10T12:00:00Z')} />
    </CompanyCountry>
  )
  const { unmount } = render(page())
  const canada = await screen.findByRole('table', { name: 'Canada, in CAD' })
  expect(within(canada).getByRole('row', { name: /^TVQ/ })).toHaveTextContent(/CAD.9\.98/)
  expect(screen.getByText(/^Canada is the country of your company\./)).toBeInTheDocument()
  expect(screen.getByText(/it claims outside Reimbear/)).toBeInTheDocument()
  // Nobody asks the tax office of their own country as a company from abroad.
  expect(screen.queryByText(/tax office/)).not.toBeInTheDocument()
  unmount()

  taxes = [...atHome, tax('JP', 'JPY', '内消費税', 1000, 8854)]
  render(page())
  expect(await screen.findByText(/^Ask the tax office of each country/)).toBeInTheDocument()
})
