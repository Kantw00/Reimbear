import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { type Catalogue, catalogueOf } from '../../../test/catalogues.ts'
import { stubSystemTheme } from '../../../test/system-theme.ts'
import { ToastProvider } from '../../components/Toast/Toast.tsx'
import { i18n, LANGUAGES } from '../../i18n/index.ts'
import { ThemeProvider } from '../../theme/ThemeProvider.tsx'
import { AppShellPreview } from './AppShellPreview.tsx'
import { AuthLayoutPreview } from './AuthLayoutPreview.tsx'

afterEach(() => {
  vi.unstubAllGlobals()
  window.innerWidth = 1024
})

const routes = [
  { path: '/dev/layouts/auth', Component: AuthLayoutPreview },
  { path: '/dev/layouts/app/*', Component: AppShellPreview },
]

function renderAt(address: string, width = 1280) {
  window.innerWidth = width
  stubSystemTheme('light')
  return render(
    <ThemeProvider>
      <ToastProvider>
        <RouterProvider router={createMemoryRouter(routes, { initialEntries: [address] })} />
      </ToastProvider>
    </ThemeProvider>,
  )
}

// The bear prints on the first sign-in screen of a launch, and a stamp waits until it is out.
function finishPrint(container: HTMLElement) {
  const printing = container.querySelector('[data-printing]')
  if (printing) fireEvent.animationEnd(printing)
}

test('the sample sign-in screen shows the stamp once its form is sent', async () => {
  const user = userEvent.setup()
  const { container } = renderAt('/dev/layouts/auth')
  finishPrint(container)
  expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
  expect(container.querySelector('[data-stamp]')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(container.querySelector('[data-stamp]')).toBeInTheDocument()
  expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent('You are signed in.')
  expect(await axeViolations(container)).toEqual([])
})

test('the sample sign-in screen can start in its success state', () => {
  const { container } = renderAt('/dev/layouts/auth?stamped')
  finishPrint(container)
  expect(container.querySelector('[data-stamp]')).toBeInTheDocument()
  expect(screen.getByText('You are signed in. Your company is opening.')).toBeInTheDocument()
})

test('the sample sign-in screen offers no trusted device', () => {
  renderAt('/dev/layouts/auth')
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
})

test('the sample members screen sits in the shell, and its invitation ends with a message', async () => {
  const user = userEvent.setup()
  const { container } = renderAt('/dev/layouts/app/members')
  expect(within(screen.getByRole('main')).getByRole('heading', { level: 1, name: 'Members' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Members' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('table', { name: 'Members' })).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])

  await user.click(screen.getByRole('button', { name: 'Invite a member' }))
  await user.click(screen.getByRole('button', { name: 'Send the invitation' }))
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('Invitation sent')
})

test('the other pages of the sample shell are empty states', async () => {
  const { container } = renderAt('/dev/layouts/app/activity', 390)
  expect(screen.getByRole('heading', { level: 1, name: 'Nothing here yet' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Open the menu' })).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})

function keys(messages: Catalogue, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [prefix + key] : keys(value, `${prefix}${key}.`),
  )
}

test.each(Object.keys(LANGUAGES))('the sample screens have all their texts in %s', async (language) => {
  await i18n.changeLanguage(language)
  for (const address of ['/dev/layouts/auth?stamped', '/dev/layouts/app/members', '/dev/layouts/app/sso']) {
    const { unmount } = renderAt(address)
    // A text that is missing from a catalogue shows as its key.
    expect(keys(catalogueOf('en')).filter((key) => document.body.textContent.includes(key))).toEqual([])
    unmount()
  }
})
