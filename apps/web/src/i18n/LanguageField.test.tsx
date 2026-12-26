import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { LanguageField } from './LanguageField.tsx'

test('the field is named by its label and its language, and hands over the choice', async () => {
  const onChange = vi.fn()
  const { rerender } = render(<LanguageField label="Company language" value="fr" onChange={onChange} />)
  expect(screen.getByText('Company language')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Company language Français' }))
  expect(screen.getByRole('menuitemradio', { name: 'Français' })).toHaveFocus()
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Italiano' }))
  expect(onChange.mock.calls).toEqual([['it']])
  // The form holds the value: neither the field nor the interface changes by itself.
  expect(screen.getByRole('button', { name: 'Company language Français' })).toHaveFocus()
  expect(document.documentElement).toHaveAttribute('lang', 'en')

  rerender(<LanguageField label="Company language" value="it" onChange={onChange} />)
  expect(screen.getByRole('button', { name: 'Company language Italiano' })).toBeInTheDocument()
})

test('a press on the label goes to the field', async () => {
  render(<LanguageField label="Company language" value="de" onChange={() => {}} />)
  await userEvent.click(screen.getByText('Company language'))
  expect(screen.getByRole('menuitemradio', { name: 'Deutsch' })).toHaveFocus()
})

test('the field passes the accessibility rules, closed and open', async () => {
  const { container } = render(<LanguageField label="Company language" value="en" onChange={() => {}} />)
  expect(await axeViolations(container)).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Company language English' }))
  expect(await axeViolations(container)).toEqual([])
})
