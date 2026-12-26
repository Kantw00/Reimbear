import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { publishedLook } from '../../../test/looks.ts'
import { stubSystemTheme } from '../../../test/system-theme.ts'

// The bear prints once per launch, which the layout remembers: each test starts a launch of its own, with the app
// loaded anew.
let AuthLayout: typeof import('./AuthLayout.tsx').AuthLayout
let ThemeProvider: typeof import('../../theme/ThemeProvider.tsx').ThemeProvider
let useTheme: typeof import('../../theme/ThemeProvider.tsx').useTheme

beforeEach(async () => {
  vi.resetModules()
  AuthLayout = (await import('./AuthLayout.tsx')).AuthLayout
  ;({ ThemeProvider, useTheme } = await import('../../theme/ThemeProvider.tsx'))
})

afterEach(() => vi.unstubAllGlobals())

function renderLayout(options: { scheme?: 'light' | 'dark'; stamped?: boolean } = {}) {
  stubSystemTheme('light')
  localStorage.setItem('reimbear.theme', options.scheme ?? 'light')
  return render(
    <ThemeProvider>
      <AuthLayout title="Sign in" intro="Use the email address of your work account." stamped={options.stamped}>
        <form aria-label="Sign in">
          <label>
            Email address
            <input type="email" />
          </label>
        </form>
      </AuthLayout>
    </ThemeProvider>,
  )
}

test('the screen has its landmarks: the logo in the banner, the form in the main part, the switches at the foot', () => {
  renderLayout()
  expect(within(screen.getByRole('banner')).getByRole('img', { name: 'Reimbear' })).toBeInTheDocument()

  const main = screen.getByRole('main')
  expect(within(main).getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
  expect(within(main).getByText('Use the email address of your work account.')).toBeInTheDocument()
  expect(within(main).getByRole('form', { name: 'Sign in' })).toBeInTheDocument()

  const footer = screen.getByRole('contentinfo')
  expect(within(footer).getByRole('button', { name: 'Language: English' })).toBeInTheDocument()
  expect(within(footer).getByRole('radiogroup', { name: 'Appearance' })).toBeInTheDocument()
})

test('the first Tab stop is a link that skips to the form', async () => {
  const user = userEvent.setup()
  renderLayout()
  await user.tab()
  const skip = screen.getByRole('link', { name: 'Skip to main content' })
  expect(skip).toHaveFocus()
  expect(skip).toHaveAttribute('href', '#main')
  expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
})

test('the logo is the one for the mode on screen', () => {
  const { unmount } = renderLayout({ scheme: 'light' })
  const light = screen.getByRole('img', { name: 'Reimbear' }).getAttribute('src')
  unmount()
  renderLayout({ scheme: 'dark' })
  const dark = screen.getByRole('img', { name: 'Reimbear' }).getAttribute('src')
  expect(light).toMatch(/^blob:/)
  expect(dark).toMatch(/^blob:/)
  expect(dark).not.toBe(light)
})

test('the bear is a picture beside the form, on honey in light mode and as the honey bear on bark in dark mode', () => {
  const { container, unmount } = renderLayout({ scheme: 'light' })
  const panel = () => container.querySelector('[data-brand-panel]') as HTMLElement
  expect(panel()).toHaveAttribute('aria-hidden', 'true')
  expect(panel().querySelector('[data-tone="honey"]')).toBeInTheDocument()
  unmount()

  const dark = renderLayout({ scheme: 'dark' })
  expect(dark.container.querySelector('[data-brand-panel] [data-tone="bark"]')).toBeInTheDocument()
})

test('the bear prints once per launch: a second screen shows it already printed', () => {
  const first = renderLayout()
  expect(first.container.querySelector('[data-printing]')).toBeInTheDocument()
  first.unmount()

  const second = renderLayout()
  expect(second.container.querySelector('[data-printing]')).not.toBeInTheDocument()
  expect(second.container.querySelector('[data-brand-panel] svg')).toBeInTheDocument()
})

const signedIn = () => (
  <ThemeProvider>
    <AuthLayout title="Sign in" stamped>
      <p>You are signed in.</p>
    </AuthLayout>
  </ThemeProvider>
)

test('a stamp lands beside the bear when the screen says that something went well', () => {
  const { container, rerender } = renderLayout()
  fireEvent.animationEnd(container.querySelector('[data-printing]') as Element)
  expect(container.querySelector('[data-stamp]')).not.toBeInTheDocument()

  rerender(signedIn())
  expect(container.querySelector('[data-brand-panel] [data-stamp]')).toBeInTheDocument()
})

test('a stamp that comes while the bear is printing waits until the bear is out', () => {
  const { container, rerender } = renderLayout()
  rerender(signedIn())
  expect(container.querySelector('[data-stamp]')).not.toBeInTheDocument()

  fireEvent.animationEnd(container.querySelector('[data-printing]') as Element)
  expect(container.querySelector('[data-stamp]')).toBeInTheDocument()
})

test('on a later screen of the same launch the bear is out, and the stamp lands at once', () => {
  renderLayout().unmount()
  stubSystemTheme('light')
  const { container } = render(signedIn())
  expect(container.querySelector('[data-stamp]')).toBeInTheDocument()
})

test('the screen passes the accessibility rules', async () => {
  const { container } = renderLayout({ stamped: true })
  fireEvent.animationEnd(container.querySelector('[data-printing]') as Element)
  expect(container.querySelector('[data-stamp]')).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})

const PHOTO = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d07'
const LOST = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d08'

/** Brings the look of the company, as the app does. */
function Company() {
  const { showLook } = useTheme()
  useEffect(() => void showLook(null), [showLook])
  return null
}

/** The layout with the look that a company published. */
async function renderLook(...look: Parameters<typeof publishedLook>) {
  mockApi({
    'GET /api/look': () => json(publishedLook(...look)),
    [`GET /api/look/assets/${PHOTO}`]: () => new Response('photo'),
    [`GET /api/look/assets/${LOST}`]: () => json({ code: 'NOT_FOUND' }, 404),
  })
  stubSystemTheme('light')
  const rendered = render(
    <ThemeProvider>
      <Company />
      <AuthLayout title="Sign in">
        <p>The form</p>
      </AuthLayout>
    </ThemeProvider>,
  )
  await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent('Acme'))
  return rendered
}

test('a company welcomes its people in its own words, or else by its name', async () => {
  const { unmount } = await renderLook({ name: 'Acme' })
  expect(within(screen.getByRole('main')).getByText('Welcome to Acme')).toBeInTheDocument()
  unmount()

  await renderLook({ name: 'Acme', welcome: 'Good to see you.\nExpenses are paid on Fridays.' })
  expect(screen.getByText(/Good to see you\.\s+Expenses are paid on Fridays\./)).toBeInTheDocument()
  expect(screen.queryByText('Welcome to Acme')).not.toBeInTheDocument()
})

test('Reimbear itself has no welcome above the form', () => {
  renderLayout()
  expect(screen.queryByText(/Welcome/)).not.toBeInTheDocument()
})

test('the welcome image of a company takes the place of the bear', async () => {
  const { container } = await renderLook({ name: 'Acme' }, { welcome: PHOTO })
  const panel = container.querySelector('[data-brand-panel]') as HTMLElement
  // The image comes after the colours, and the bear does not stand in for it.
  expect(panel.querySelector('[data-bear]')).not.toBeInTheDocument()
  await waitFor(() => expect(panel.querySelector('img')).toHaveAttribute('src', expect.stringMatching(/^blob:/)))
  expect(panel.querySelector('[data-bear]')).not.toBeInTheDocument()
})

test('the bear is there when the welcome image does not come', async () => {
  const { container } = await renderLook({ name: 'Acme' }, { welcome: LOST })
  await waitFor(() => expect(container.querySelector('[data-brand-panel] [data-bear]')).toBeInTheDocument())
})

test('a company that hides the bear and has no welcome image has the form alone', async () => {
  const { container } = await renderLook({ name: 'Acme', showBear: false })
  expect(container.querySelector('[data-brand-panel]')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})
