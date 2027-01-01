import type { Country } from '@reimbear/core'
import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { i18n } from '../../../i18n/index.ts'
import { CompanyCountry } from '../../../i18n/locale.ts'
import { ExpenseFacts } from '../Report/ExpenseFacts.tsx'
import { expenseOf } from '../Report/testReport.ts'
import { Converted } from './Converted.tsx'
import type { Expense, Form } from './form.ts'

/** 12,840 dollars at 0.856, as the form and as a report show them. */
async function shown(language: string, country: Country, currency: string) {
  await i18n.changeLanguage(language)
  const paid = { amount: 1_284_000, currency: 'USD', spentOn: '2026-03-03' }
  const rated = { ...paid, companyAmount: 1_099_104, rate: '0.8560', rateSource: 'ecb' as const, rateDay: '2026-03-03' }
  const { container } = render(
    <CompanyCountry value={country}>
      <Converted
        form={{ ...paid, charged: null } as Form}
        paidIn="USD"
        expense={rated as Expense}
        companyCurrency={currency}
        change={() => {}}
        error={undefined}
      />
      <ExpenseFacts expense={expenseOf(rated)} names={new Map()} currency={currency} />
    </CompanyCountry>,
  )
  return container
}

test.each([
  ['fr', 'CH', 'CHF', '10’991.04 CHF', '1 USD = 0.856 CHF'],
  ['de', 'CH', 'CHF', 'CHF 10’991.04', 'USD 1 = CHF 0.856'],
  ['de', 'FR', 'EUR', '10.991,04 EUR', '1 USD = 0,856 EUR'],
  ['de', 'AT', 'EUR', 'EUR 10.991,04', 'USD 1 = EUR 0,856'],
] as const)('in %s for a company of %s, a rate is written as the amount above it', async (...given) => {
  const [language, country, currency, amount, rate] = given
  const page = await shown(language, country, currency)
  expect(page.querySelector('output')).toHaveTextContent(amount)
  const [form, facts] = [page.querySelector('output')?.parentElement, page.querySelector('dl')]
  expect(form).toHaveTextContent(`${rate}, `)
  expect(facts).toHaveTextContent(`${rate}, `)
})

test.each([
  ['en', 'European Commission, March 2026'],
  ['de', 'Europäische Kommission, März 2026'],
  ['fr', 'Commission européenne, mars 2026'],
  ['it', 'Commissione europea, marzo 2026'],
])('in %s, a monthly rate is named with its month, in the form and in a report', async (language, source) => {
  await i18n.changeLanguage(language)
  const paid = { amount: 10_000, currency: 'EGP', spentOn: '2026-03-03' }
  const rated = {
    ...paid,
    companyAmount: 179,
    rate: '0.0179',
    rateSource: 'ec-monthly' as const,
    rateDay: '2026-03-01',
  }
  const { container } = render(
    <>
      <Converted
        form={{ ...paid, charged: null } as Form}
        paidIn="EGP"
        expense={rated as Expense}
        companyCurrency="EUR"
        change={() => {}}
        error={undefined}
      />
      <ExpenseFacts expense={expenseOf(rated)} names={new Map()} currency="EUR" />
    </>,
  )
  expect(container.querySelector('output')?.parentElement).toHaveTextContent(source)
  expect(container.querySelector('dl')).toHaveTextContent(source)
})
