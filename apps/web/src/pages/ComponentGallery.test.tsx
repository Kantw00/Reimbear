import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { type Catalogue, catalogueOf } from '../../test/catalogues.ts'
import { stubSystemTheme } from '../../test/system-theme.ts'
import { ToastProvider } from '../components/Toast/Toast.tsx'
import { i18n, LANGUAGES } from '../i18n/index.ts'
import { ThemeProvider } from '../theme/ThemeProvider.tsx'
import { ComponentGallery } from './ComponentGallery.tsx'

afterEach(() => vi.unstubAllGlobals())

/** The full key of every message of a catalogue, such as `gallery.title`. */
function keys(messages: Catalogue, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [prefix + key] : keys(value, `${prefix}${key}.`),
  )
}

function renderGallery() {
  stubSystemTheme('light')
  return render(
    <ThemeProvider>
      <ToastProvider>
        <ComponentGallery />
      </ToastProvider>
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
      ...['Table', 'Tabs', 'Pagination', 'Dialog', 'Menu', 'Toast', 'Avatar', 'EmptyState', 'Stamp', 'Icons'],
      ...['AuthLayout', 'AppShell'],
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
  await user.click(screen.getByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('menuitemradio', { name }))
  // A text that is missing from a catalogue shows as its key.
  expect(keys(catalogueOf('en')).filter((key) => container.textContent.includes(key))).toEqual([])
})

test('the gallery lets a reviewer change the language and the mode', async () => {
  const user = userEvent.setup()
  renderGallery()

  await user.click(screen.getByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('menuitemradio', { name: 'Deutsch' }))
  expect(screen.getByRole('heading', { level: 1, name: 'Komponentengalerie' })).toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Dunkel' }))
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
})

test('the scenes of the empty states are labelled in the language of the page', async () => {
  await i18n.changeLanguage('fr')
  renderGallery()
  const section = screen.getByRole('region', { name: 'EmptyState' })
  for (const label of ['Vide', 'Approuvé', 'Erreur', 'Hors connexion']) {
    expect(within(section).getByText(label)).toBeInTheDocument()
  }
})

test('the gallery shows each layout as a page of its own, at the width of a phone too', () => {
  renderGallery()
  const frames = [...document.querySelectorAll('iframe')].map((frame) => [frame.title, frame.getAttribute('src')])
  expect(frames).toEqual([
    ['AuthLayout: Default, Full width', '/dev/layouts/auth'],
    ['AuthLayout: Default, 390 px wide', '/dev/layouts/auth'],
    ['AuthLayout: After a success, Full width', '/dev/layouts/auth?stamped'],
    ['AuthLayout: After a success, 390 px wide', '/dev/layouts/auth?stamped'],
    ['AppShell: Default, Full width', '/dev/layouts/app/members'],
    ['AppShell: Default, 390 px wide', '/dev/layouts/app/members'],
    ['AppShell: Empty page, Full width', '/dev/layouts/app/activity'],
    ['AppShell: Empty page, 390 px wide', '/dev/layouts/app/activity'],
  ])
})

test('the gallery opens a dialog and shows a message', async () => {
  const user = userEvent.setup()
  renderGallery()
  // The first of these buttons is the one of the Dialog section.
  await user.click(screen.getAllByRole('button', { name: 'Invite a member' })[0] as HTMLElement)
  expect(screen.getByRole('dialog', { name: 'Invite a member' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Send the invitation' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  await user.click(screen.getAllByRole('button', { name: 'Show the message' })[1] as HTMLElement)
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('Invitation sent')
})
