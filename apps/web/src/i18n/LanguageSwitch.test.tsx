import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { applyLanguage, type Language, onLanguageChosen } from './index.ts'
import { LanguageSwitch } from './LanguageSwitch.tsx'

test('the four languages are offered with their flags, under their own names', async () => {
  render(<LanguageSwitch />)
  await userEvent.click(screen.getByRole('button', { name: 'Language: English' }))
  const items = screen.getAllByRole('menuitemradio')
  expect(items.map((item) => item.textContent)).toEqual(['English', 'Français', 'Deutsch', 'Italiano'])
  expect(items.map((item) => item.getAttribute('lang'))).toEqual(['en', 'fr', 'de', 'it'])
  expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false'])
  for (const item of items) expect(item.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument()
  expect(items[0]).toHaveFocus()
})

test('the button shows the flag and the name of the language', () => {
  render(<LanguageSwitch />)
  const button = screen.getByRole('button', { name: 'Language: English' })
  expect(button).toHaveTextContent(/^English$/)
  // The flag and the arrow.
  expect(button.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2)
})

test('a choice changes the text and <html lang>, is remembered and is told; the language of an account is not told', async () => {
  const told: Language[] = []
  const stop = onLanguageChosen((language) => told.push(language))
  render(<LanguageSwitch />)
  await userEvent.click(screen.getByRole('button', { name: 'Language: English' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Français' }))
  expect(screen.getByRole('button', { name: /^Langue\s: Français$/ })).toHaveFocus()
  expect([document.documentElement.lang, localStorage.getItem('reimbear.language'), told]).toEqual(['fr', 'fr', ['fr']])
  await act(() => applyLanguage('de'))
  expect([document.documentElement.lang, localStorage.getItem('reimbear.language'), told]).toEqual(['de', 'de', ['fr']])

  stop()
  await userEvent.click(screen.getByRole('button', { name: 'Sprache: Deutsch' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Italiano' }))
  expect(screen.getByRole('button', { name: 'Lingua: Italiano' })).toBeInTheDocument()
  expect(told).toEqual(['fr'])
})

test('the switch passes the accessibility rules, closed and open', async () => {
  const { container } = render(<LanguageSwitch />)
  expect(await axeViolations(container)).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Language: English' }))
  expect(await axeViolations(container)).toEqual([])
})
