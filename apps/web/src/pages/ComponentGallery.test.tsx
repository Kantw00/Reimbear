import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { stubSystemTheme } from '../../test/system-theme.ts'
import en from '../i18n/en.json' with { type: 'json' }
import { LANGUAGES } from '../i18n/index.ts'
import { ThemeProvider } from '../theme/ThemeProvider.tsx'
import { ComponentGallery } from './ComponentGallery.tsx'

afterEach(() => vi.unstubAllGlobals())

type Messages = { [key: string]: string | Messages }

/** The full key of every message of a catalogue, such as `gallery.title`. */
function keys(messages: Messages, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [prefix + key] : keys(value, `${prefix}${key}.`),
  )
}

function renderGallery() {
  stubSystemTheme('light')
  return render(
    <ThemeProvider>
      <ComponentGallery />
    </ThemeProvider>,
  )
}

test('the gallery has a section for each component', () => {
  renderGallery()
  expect(screen.getByRole('heading', { level: 1, name: 'Component gallery' })).toBeInTheDocument()
  expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(
    expect.arrayContaining([
      ...['Button', 'TextField', 'PasswordField', 'CodeField', 'Select', 'FormField', 'Checkbox', 'Switch'],
      ...['Alert', 'Badge', 'Card', 'Spinner', 'Skeleton'],
    ]),
  )
  expect(document.title).toBe('Component gallery – Reimbear')
})

test('the gallery passes the accessibility rules', async () => {
  const { container } = renderGallery()
  expect(await axeViolations(container)).toEqual([])
})

test.each(Object.entries(LANGUAGES))('the gallery has all its texts in %s', async (_language, name) => {
  const user = userEvent.setup()
  const { container } = renderGallery()
  await user.selectOptions(screen.getAllByRole('combobox')[0] as HTMLElement, name)
  // A text that is missing from a catalogue shows as its key.
  expect(keys(en).filter((key) => container.textContent.includes(key))).toEqual([])
})

test('the gallery lets a reviewer change the language and the mode', async () => {
  const user = userEvent.setup()
  renderGallery()

  await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'Deutsch')
  expect(screen.getByRole('heading', { level: 1, name: 'Komponentengalerie' })).toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Dunkel' }))
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
})
