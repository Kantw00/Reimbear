import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Amount } from './Amount.tsx'

const textOf = (container: Element) => container.textContent?.replaceAll('\u00a0', ' ').trim()

test('an amount has the code of its currency', async () => {
  const { container } = render(<Amount amount={128_425} currency="CHF" />)
  expect(textOf(container)).toBe('CHF 1,284.25')
  expect(await axeViolations(container)).toEqual([])
})

test('an amount in another currency stands beside what it is worth in that of the company', async () => {
  const { container } = render(<Amount amount={5200} currency="JPY" companyAmount={2652} companyCurrency="CHF" />)
  expect(textOf(container)).toBe('CHF 26.52 paid JPY 5,200')
  expect(await axeViolations(container)).toEqual([])
})

test('an amount in the currency of the company is shown once', () => {
  const { container } = render(<Amount amount={4650} currency="EUR" companyAmount={4650} companyCurrency="EUR" />)
  expect(textOf(container)).toBe('EUR 46.50')
})

test('without a rate, only what was paid is known', () => {
  const { container } = render(<Amount amount={100} currency="KPW" companyAmount={null} companyCurrency="EUR" />)
  expect(textOf(container)).toBe('KPW 1.00')
})

test('an expense that has no amount yet says so', () => {
  const { container } = render(<Amount amount={null} currency={null} />)
  expect(textOf(container)).toBe('No amount yet')
})

test('it is written as the language writes it', async () => {
  await i18n.changeLanguage('de')
  const { container } = render(<Amount amount={128_425} currency="EUR" />)
  expect(textOf(container)).toBe('1.284,25 EUR')
})
