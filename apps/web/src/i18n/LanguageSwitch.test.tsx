import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { detectLanguage, i18n } from './index.ts'
import { LanguageSwitch } from './LanguageSwitch.tsx'

test('the four languages are offered under their own names', () => {
  render(<LanguageSwitch />)
  const options = screen.getAllByRole('option')
  expect(options.map((option) => option.textContent)).toEqual(['English', 'Français', 'Deutsch', 'Italiano'])
  expect(options.map((option) => option.getAttribute('lang'))).toEqual(['en', 'fr', 'de', 'it'])
  expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('en')
})

test('switching language changes the text and <html lang>', async () => {
  const user = userEvent.setup()
  render(<LanguageSwitch />)
  expect(document.documentElement).toHaveAttribute('lang', 'en')

  await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'Français')
  expect(screen.getByRole('combobox', { name: 'Langue' })).toHaveValue('fr')
  expect(document.documentElement).toHaveAttribute('lang', 'fr')

  await user.selectOptions(screen.getByRole('combobox', { name: 'Langue' }), 'Italiano')
  expect(screen.getByRole('combobox', { name: 'Lingua' })).toHaveValue('it')
  expect(document.documentElement).toHaveAttribute('lang', 'it')
})

test('the chosen language is remembered on this device', async () => {
  const user = userEvent.setup()
  render(<LanguageSwitch />)

  await user.selectOptions(screen.getByRole('combobox'), 'Deutsch')
  expect(i18n.language).toBe('de')
  expect(detectLanguage(localStorage.getItem('reimbear.language'), ['en'])).toBe('de')
})

test('the switch passes the accessibility rules', async () => {
  const { container } = render(<LanguageSwitch />)
  expect(await axeViolations(container)).toEqual([])
})
