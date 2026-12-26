import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type ReactNode, useEffect } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { stubSystemTheme } from '../../../test/system-theme.ts'
import { ToastProvider, useToast } from '../../components/Toast/Toast.tsx'
import { PeopleIcon, RulesIcon, SecurityIcon } from '../../icons/index.ts'
import { ThemeProvider } from '../../theme/ThemeProvider.tsx'
import { AppShell } from './AppShell.tsx'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.innerWidth = 1024
})

/** Gives the banner a height, which the test environment does not lay out. */
function layOutBanner(height: number) {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'HEADER' ? height : 0
  })
}

const signOut = vi.fn()

function renderShell(options: { width?: number; at?: string; page?: ReactNode; notices?: ReactNode } = {}) {
  window.innerWidth = options.width ?? 1280
  stubSystemTheme('light')
  return render(
    <ThemeProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={[options.at ?? '/members']}>
          <AppShell
            navigation={[
              { to: '/members', label: 'Members', icon: <PeopleIcon /> },
              { to: '/settings', label: 'Company settings', icon: <RulesIcon /> },
              { to: '/sso', label: 'Single sign-on', icon: <SecurityIcon /> },
            ]}
            companySwitcher={<p>Alpenblick AG</p>}
            notices={options.notices}
            account={{ name: 'Mia Keller', items: [{ id: 'sign-out', label: 'Sign out', onSelect: signOut }] }}
          >
            {options.page ?? <h1>Members</h1>}
          </AppShell>
        </MemoryRouter>
      </ToastProvider>
    </ThemeProvider>,
  )
}

test('the first Tab stop is a link that skips to the content', async () => {
  const user = userEvent.setup()
  renderShell()
  await user.tab()
  const skip = screen.getByRole('link', { name: 'Skip to main content' })
  expect(skip).toHaveFocus()
  expect(skip).toHaveAttribute('href', '#main')
  expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  expect(within(screen.getByRole('main')).getByRole('heading', { level: 1, name: 'Members' })).toBeInTheDocument()
})

test('on a wide screen the banner holds the logo, the company, the switches and the account menu', async () => {
  const user = userEvent.setup()
  renderShell()
  const banner = screen.getByRole('banner')
  expect(within(banner).getByRole('link', { name: 'Reimbear, home page' })).toHaveAttribute('href', '/')
  expect(within(banner).getByText('Alpenblick AG')).toBeInTheDocument()
  expect(within(banner).getByRole('button', { name: 'Language: English' })).toBeInTheDocument()
  expect(within(banner).getByRole('radiogroup', { name: 'Appearance' })).toBeInTheDocument()
  expect(within(banner).queryByRole('button', { name: 'Open the menu' })).not.toBeInTheDocument()

  // What the button shows, the name, is part of what a screen reader calls it.
  const account = within(banner).getByRole('button', { name: 'Account of Mia Keller' })
  expect(account).toHaveTextContent(/^Mia Keller$/)
  await user.click(account)
  await user.click(screen.getByRole('menuitem', { name: 'Sign out' }))
  expect(signOut).toHaveBeenCalledTimes(1)
})

test('between 720 px and 1024 px the banner keeps the company whole, and the switches stand under the navigation', () => {
  renderShell({ width: 768 })
  const banner = screen.getByRole('banner')
  expect(within(banner).getByText('Alpenblick AG')).toBeInTheDocument()
  expect(within(banner).getByRole('button', { name: 'Account of Mia Keller' })).toBeInTheDocument()
  expect(within(banner).queryByRole('button', { name: 'Open the menu' })).not.toBeInTheDocument()
  // The banner has no room for them at this width: they would crush the company.
  expect(within(banner).queryByRole('button', { name: 'Language: English' })).not.toBeInTheDocument()
  expect(within(banner).queryByRole('radiogroup', { name: 'Appearance' })).not.toBeInTheDocument()

  // They are on the page once, after the navigation in the order of the Tab key, in a landmark of their own: all
  // content of a page belongs to one.
  const navigation = screen.getByRole('navigation', { name: 'Main navigation' })
  const preferences = screen.getByRole('region', { name: 'Language and appearance' })
  const language = within(preferences).getByRole('button', { name: 'Language: English' })
  const appearance = within(preferences).getByRole('radiogroup', { name: 'Appearance' })
  expect(screen.getAllByRole('button', { name: 'Language: English' })).toHaveLength(1)
  expect(screen.getAllByRole('radiogroup', { name: 'Appearance' })).toHaveLength(1)
  expect(navigation.compareDocumentPosition(language) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(language.compareDocumentPosition(appearance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(language.compareDocumentPosition(screen.getByRole('main')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('from 1024 px the switches are in the banner and nowhere else', () => {
  renderShell({ width: 1024 })
  const banner = screen.getByRole('banner')
  expect(within(banner).getByRole('button', { name: 'Language: English' })).toBeInTheDocument()
  expect(within(banner).getByRole('radiogroup', { name: 'Appearance' })).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Language: English' })).toHaveLength(1)
  expect(screen.getAllByRole('radiogroup', { name: 'Appearance' })).toHaveLength(1)
  expect(screen.queryByRole('region', { name: 'Language and appearance' })).not.toBeInTheDocument()
})

test('the page keeps the height of the banner clear when it scrolls to a control, for as long as the shell is there', () => {
  layOutBanner(72)
  const { unmount } = renderShell()
  expect(document.documentElement.style.getPropertyValue('--rb-covered-top')).toBe('72px')
  unmount()
  expect(document.documentElement.style.getPropertyValue('--rb-covered-top')).toBe('')
})

test('the navigation is a named landmark that marks the current page', () => {
  renderShell({ at: '/settings' })
  const navigation = screen.getByRole('navigation', { name: 'Main navigation' })
  expect(
    within(navigation)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(['Members', 'Company settings', 'Single sign-on'])
  expect(within(navigation).getByRole('link', { name: 'Company settings' })).toHaveAttribute('aria-current', 'page')
  expect(within(navigation).getByRole('link', { name: 'Members' })).not.toHaveAttribute('aria-current')
})

test('under 720 px the navigation and the switches wait in a drawer', async () => {
  const user = userEvent.setup()
  renderShell({ width: 390 })
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Language: English' })).not.toBeInTheDocument()
  // The account menu stays in the banner.
  expect(screen.getByRole('button', { name: 'Account of Mia Keller' })).toBeInTheDocument()

  const open = screen.getByRole('button', { name: 'Open the menu' })
  expect(open).toHaveAttribute('aria-expanded', 'false')
  await user.click(open)

  const drawer = screen.getByRole('dialog', { name: 'Menu' })
  expect(within(drawer).getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
  expect(within(drawer).getByText('Alpenblick AG')).toBeInTheDocument()
  expect(within(drawer).getByRole('button', { name: 'Language: English' })).toBeInTheDocument()
  expect(within(drawer).getByRole('radiogroup', { name: 'Appearance' })).toBeInTheDocument()
})

test('the drawer keeps the focus, closes with Escape and returns the focus to its button', async () => {
  const user = userEvent.setup()
  renderShell({ width: 390 })
  const open = screen.getByRole('button', { name: 'Open the menu' })
  await user.click(open)
  const drawer = screen.getByRole('dialog', { name: 'Menu' })
  expect(drawer).toContainElement(document.activeElement as HTMLElement)

  for (let press = 0; press < 12; press++) {
    await user.tab()
    expect(drawer).toContainElement(document.activeElement as HTMLElement)
  }
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(open).toHaveFocus()
})

const answer = { arrives: () => {} }

/** A page that raises a message when an answer arrives, whatever is open by then. */
function PageThatWaits() {
  const toast = useToast()
  useEffect(() => {
    answer.arrives = () => void toast.show({ kind: 'success', message: 'Invitation sent.' })
  }, [toast])
  return <h1>Members</h1>
}

test('a message raised while the drawer is open is not in a part of the page that is set aside', async () => {
  const user = userEvent.setup()
  const { container } = renderShell({ width: 390, page: <PageThatWaits /> })
  await user.click(screen.getByRole('button', { name: 'Open the menu' }))
  const drawer = screen.getByRole('dialog', { name: 'Menu' })
  expect(container).toHaveAttribute('inert')
  act(() => answer.arrives())

  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(region.closest('[inert]')).toBeNull()
  // Nor does the drawer hide it from screen readers, as `aria-modal="true"` would hide all that is outside it.
  expect(drawer).not.toHaveAttribute('aria-modal')
  expect(within(region).getByRole('status')).toHaveTextContent('SuccessInvitation sent.')

  // Its button can be reached with the Tab key and pressed while the drawer is still open.
  const dismiss = within(region).getByRole('button', { name: 'Dismiss' })
  await user.tab({ shift: true })
  expect(dismiss).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(within(region).queryByRole('listitem')).not.toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBeInTheDocument()
})

test('the drawer closes with its button and when a page is chosen', async () => {
  const user = userEvent.setup()
  renderShell({ width: 390 })
  await user.click(screen.getByRole('button', { name: 'Open the menu' }))
  await user.click(screen.getByRole('button', { name: 'Close the menu' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Open the menu' }))
  await user.click(screen.getByRole('link', { name: 'Single sign-on' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a drawer that was open when the screen became wide does not come back when it narrows', async () => {
  const user = userEvent.setup()
  window.innerWidth = 390
  const setScheme = stubSystemTheme('light')
  // Telling the page that its system changed makes it ask again how wide the screen is.
  const resize = (width: number) =>
    act(() => {
      window.innerWidth = width
      setScheme('light')
    })
  const { container } = render(
    <ThemeProvider>
      <MemoryRouter>
        <AppShell navigation={[]} account={{ name: 'Mia Keller', items: [] }}>
          <h1>Members</h1>
        </AppShell>
      </MemoryRouter>
    </ThemeProvider>,
  )
  await user.click(screen.getByRole('button', { name: 'Open the menu' }))
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBeInTheDocument()

  resize(1280)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(container).not.toHaveAttribute('inert')
  resize(390)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Open the menu' })).toHaveAttribute('aria-expanded', 'false')
})

test('the shell passes the accessibility rules, wide, in between, narrow and with the drawer open', async () => {
  // The shell is a whole page: all that it shows has to be in a landmark.
  const wide = renderShell()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  wide.unmount()
  const between = renderShell({ width: 768 })
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  between.unmount()

  const user = userEvent.setup()
  renderShell({ width: 390 })
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Open the menu' }))
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test.each([1280, 768, 390])('at %d px the notices stand in the banner, just before the account menu', (width) => {
  renderShell({ width, notices: <button type="button">Notices</button> })
  const banner = within(screen.getByRole('banner'))
  const notices = banner.getByRole('button', { name: 'Notices' })
  const account = banner.getByRole('button', { name: 'Account of Mia Keller' })
  const buttons = banner.getAllByRole('button')
  expect(buttons.indexOf(account)).toBe(buttons.indexOf(notices) + 1)
})
