import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { stubSystemTheme } from '../../test/system-theme.ts'
import { i18n } from '../i18n/index.ts'
import { ThemeProvider } from './ThemeProvider.tsx'
import { ThemeSwitch } from './ThemeSwitch.tsx'

afterEach(() => vi.unstubAllGlobals())

function renderSwitch() {
  return render(
    <ThemeProvider>
      <ThemeSwitch />
    </ThemeProvider>,
  )
}

test('the switch offers the system, light and dark, and starts on the system', () => {
  stubSystemTheme('dark')
  renderSwitch()
  const group = screen.getByRole('radiogroup', { name: 'Appearance' })
  expect(group).toBeInTheDocument()
  expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('value'))).toEqual(['system', 'light', 'dark'])
  expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
})

test('choosing a mode applies it and remembers it', async () => {
  stubSystemTheme('light')
  const user = userEvent.setup()
  const { unmount } = renderSwitch()

  await user.click(screen.getByText('Dark'))
  expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark')

  unmount()
  renderSwitch()
  expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
})

test('the arrow keys move from one mode to the next', async () => {
  stubSystemTheme('light')
  const user = userEvent.setup()
  renderSwitch()

  await user.tab()
  expect(screen.getByRole('radio', { name: 'System' })).toHaveFocus()
  await user.keyboard('{ArrowRight}')
  expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked()
  expect(document.documentElement).toHaveAttribute('data-theme', 'light')
})

test('the switch follows the language and passes the accessibility rules', async () => {
  stubSystemTheme('light')
  await i18n.changeLanguage('de')
  const { container } = renderSwitch()
  expect(screen.getByRole('radiogroup', { name: 'Darstellung' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Dunkel' })).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})
