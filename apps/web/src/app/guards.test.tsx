import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, test, vi } from 'vitest'
import { ACCOUNT_PAGE, json, mockApi } from '../../test/api-mock.ts'
import { axeViolations } from '../../test/axe.ts'
import { homeAnswers } from '../../test/home-answers.ts'
import { renderApp } from '../../test/render-app.tsx'
import { stubSystemTheme } from '../../test/system-theme.ts'
import { api } from '../api/client.ts'
import { useSession } from '../api/session.tsx'
import { ToastProvider } from '../components/index.ts'
import { i18n } from '../i18n/index.ts'
import { ThemeProvider } from '../theme/ThemeProvider.tsx'
import { Guarded } from './guards.tsx'
import { PATHS } from './paths.ts'

// The number beside "Review" asks a request of its own, which these tests are not about.
vi.mock('./slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => null }))

const ACME = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01', name: 'Acme', roles: ['admin'], ssoRequired: false }
const BRAVO = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0b02', name: 'Bravo', roles: ['accountant'], ssoRequired: false }
const NOT_FOUND = () => json({ code: 'NOT_FOUND' }, 404)
const ada = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada Admin', email: 'ada@acme.test', locale: 'en' }
const bob = { ...ada, id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c04', name: 'Bob Beta', email: 'bob@bravo.test' }

const setUp = { 'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }) }
const signedOut = { ...setUp, 'GET /api/session': () => json({ code: 'UNAUTHENTICATED' }, 401) }
const sessionOf = (user = ada, next: string | null = null) => ({
  ...setUp,
  'GET /api/session': () => json({ user, method: 'password+totp', next, ssoCompanyId: null }),
})
/** What the pages ask for when they open. */
const PAGES = {
  'GET /api/members': () => json({ members: [] }),
  'GET /api/invitations': () => json({ invitations: [] }),
  'GET /api/teams': () => json({ teams: [] }),
  'GET /api/sso/providers': () => json({ providers: [] }),
  'GET /api/audit-events': () => json({ events: [] }),
  'GET /api/account/sessions': () => json({ sessions: [] }),
}
const DETAILS = { ...ACME, country: 'CH', currency: 'CHF', locale: 'de' }
const inCompanies = (...companies: object[]) => ({
  ...PAGES,
  ...ACCOUNT_PAGE,
  'GET /api/companies': () => json({ companies }),
  'GET /api/companies/current': () => json(DETAILS),
})
const signedIn = { ...sessionOf(), ...inCompanies(ACME) }

const keysOf = (calls: { key: string }[]) => calls.map((call) => call.key)
const linksOf = (navigation: HTMLElement) =>
  within(navigation)
    .getAllByRole('link')
    .map((link) => link.textContent)

test('before the first company is made, every page is the setup', async () => {
  mockApi({ ...signedOut, 'GET /api/setup': () => json({ setupNeeded: true, signups: 'closed' }) })
  const { location } = renderApp('/invitation')
  await waitFor(() => expect(location()).toBe('/setup'))
  expect(await screen.findByRole('heading', { level: 1, name: 'Set up Reimbear' })).toBeInTheDocument()
})

test('once the first company is made, the setup leads to sign-in', async () => {
  mockApi(signedOut)
  const { location } = renderApp('/setup')
  await waitFor(() => expect(location()).toBe('/sign-in'))
})

test('a signed-out visitor is sent to sign-in and comes back where they wanted to go', async () => {
  mockApi(signedOut)
  const { location, unmount } = renderApp('/members')
  await waitFor(() => expect(location()).toBe('/sign-in?return_to=%2Fmembers'))
  unmount()

  mockApi(signedIn)
  const later = renderApp('/sign-in?return_to=%2Fmembers')
  await waitFor(() => expect(later.location()).toBe('/members'))
})

test('a session that still owes its second factor sees only that screen', async () => {
  mockApi(sessionOf(ada, 'second-factor'))
  const { location } = renderApp('/members')
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor'))
})

test('the second factor keeps the page that the person wanted', async () => {
  mockApi({
    ...sessionOf(ada, 'second-factor-setup'),
    'POST /api/second-factor/setup': () => json({ uri: 'otpauth://totp/a?secret=b', secret: 'JBSWY3DPEHPK3PXP' }),
  })
  const { location } = renderApp('/sign-in?return_to=%2Fmembers')
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor/setup?return_to=%2Fmembers'))
})

/** The page that shows the recovery codes once, and continues when they are saved. */
function CodesPage() {
  const { refresh } = useSession()
  return (
    <button type="button" onClick={() => void refresh()}>
      I saved my codes
    </button>
  )
}

/** Opens the setup of the second factor. `returnAfter` makes the server answer something else, then comes back to it. */
async function openCodesPage() {
  stubSystemTheme('light')
  let answers: Parameters<typeof mockApi>[0] = sessionOf(ada, 'second-factor-setup')
  const { calls } = mockApi({
    ...setUp,
    ...inCompanies(ACME),
    'GET /api/session': (...request) => answers['GET /api/session']?.(...request) ?? NOT_FOUND(),
  })
  const router = createMemoryRouter(
    [
      {
        element: <Guarded />,
        children: [
          { path: PATHS.secondFactorSetup, element: <CodesPage /> },
          { path: '*', element: null },
        ],
      },
    ],
    { initialEntries: [`${PATHS.secondFactorSetup}?return_to=%2Fmembers`] },
  )
  render(
    <ThemeProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </ThemeProvider>,
  )
  const saved = await screen.findByRole('button', { name: 'I saved my codes' })
  const asked = () => keysOf(calls).filter((key) => key === 'GET /api/session').length
  return {
    saved,
    location: () => router.state.location.pathname,
    returnAfter: async (next: typeof answers, comeBack: () => void) => {
      answers = next
      const before = asked()
      act(comeBack)
      await waitFor(() => expect(asked()).toBe(before + 1))
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    },
  }
}

const focus = () => void window.dispatchEvent(new Event('focus'))

test('the recovery codes stay on the screen until the person continues', async () => {
  const user = userEvent.setup()
  const { saved, location, returnAfter } = await openCodesPage()
  // The session is full as soon as the codes are made. The person stores them in another window and comes back.
  await returnAfter(sessionOf(), focus)
  expect(saved).toBeInTheDocument()

  // Another tab opens the app.
  const otherTab = new BroadcastChannel('reimbear.session')
  await returnAfter(sessionOf(), () => otherTab.postMessage('signed in'))
  otherTab.close()
  expect(saved).toBeInTheDocument()

  await user.click(saved)
  await waitFor(() => expect(location()).toBe('/members'))
})

test.each([
  ['a sign-out', signedOut, '/sign-in'],
  ['the sign-in of someone else', sessionOf(bob), '/members'],
])('%s takes the recovery codes off the screen', async (_, answers, address) => {
  const { saved, location, returnAfter } = await openCodesPage()
  await returnAfter(answers, focus)
  await waitFor(() => expect(location()).toBe(address))
  expect(saved).not.toBeInTheDocument()
})

test.each(['/invitation', '/email/verify', '/password/forgot', '/password/reset'])(
  '%s works for everyone',
  async (address) => {
    mockApi(signedOut)
    const first = renderApp(address)
    await screen.findByRole('heading', { level: 1 })
    expect(first.location()).toBe(address)
    first.unmount()

    mockApi(signedIn)
    const second = renderApp(address)
    await screen.findByRole('heading', { level: 1 })
    expect(second.location()).toBe(address)
    second.unmount()

    mockApi(sessionOf(ada, 'second-factor'))
    const third = renderApp(address)
    await screen.findByRole('heading', { level: 1 })
    expect(third.location()).toBe(address)
  },
)

test('sign-in never leads to another site', async () => {
  mockApi(signedIn)
  const { location } = renderApp('/sign-in?return_to=/%09/evil.test')
  await waitFor(() => expect(location()).toBe('/'))
})

test('each request carries the company chosen in this tab', async () => {
  sessionStorage.setItem('reimbear.company', BRAVO.id)
  const { calls } = mockApi({ ...sessionOf(), ...inCompanies(ACME, BRAVO) })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  expect(calls.find((call) => call.key === 'GET /api/companies/current')?.company).toBe(BRAVO.id)
})

test('a company that is not one of the person gives way to the first of theirs', async () => {
  sessionStorage.setItem('reimbear.company', '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d04')
  const { calls } = mockApi({ ...sessionOf(), ...inCompanies(ACME, BRAVO) })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  expect(calls.find((call) => call.key === 'GET /api/companies/current')?.company).toBe(ACME.id)
})

test('the company switcher appears with more than one company, and changes the company of the tab', async () => {
  const user = userEvent.setup()
  const { calls } = mockApi({ ...sessionOf(), ...inCompanies(ACME, BRAVO) })
  renderApp('/activity')
  const navigation = await screen.findByRole('navigation')
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Company' }), 'Bravo')
  await waitFor(() =>
    expect(calls).toContainEqual(expect.objectContaining({ key: 'GET /api/companies/current', company: BRAVO.id })),
  )
  // The menu follows the roles that the person has there.
  expect(linksOf(navigation)).toContain('Activity')
  expect(linksOf(navigation)).not.toContain('Members')
  expect(sessionStorage.getItem('reimbear.company')).toBe(BRAVO.id)
})

test('the navigation shows what the roles allow', async () => {
  mockApi(signedIn)
  const { unmount } = renderApp('/account')
  await screen.findByRole('link', { name: 'Members' })
  expect(linksOf(screen.getByRole('navigation'))).toEqual(
    expect.arrayContaining(['Members', 'Company', 'Single sign-on', 'Activity', 'Account']),
  )
  expect(screen.queryByRole('combobox', { name: 'Company' })).not.toBeInTheDocument()
  unmount()

  mockApi({ ...sessionOf(), ...inCompanies(BRAVO) })
  renderApp('/account')
  expect(await screen.findByRole('link', { name: 'Activity' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Members' })).not.toBeInTheDocument()
})

test('the interface takes the language of the account, and saves nothing', async () => {
  const { calls } = mockApi({ ...sessionOf({ ...ada, locale: 'fr' }), ...inCompanies(ACME) })
  renderApp('/account')
  expect(await screen.findByRole('heading', { level: 1, name: 'Compte' })).toBeInTheDocument()
  expect(document.documentElement).toHaveAttribute('lang', 'fr')
  expect(keysOf(calls)).not.toContain('PATCH /api/account')
})

test('a language chosen in the frame is saved to the account, once', async () => {
  const user = userEvent.setup()
  const { calls } = mockApi({
    ...signedIn,
    'PATCH /api/account': () => json({ user: { ...ada, locale: 'it' } }),
  })
  renderApp('/members')
  await screen.findByRole('heading', { level: 1, name: 'Members' })
  await user.click(screen.getByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('menuitemradio', { name: 'Italiano' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Membri' })).toBeInTheDocument()
  await waitFor(() => expect(keysOf(calls)).toContain('PATCH /api/account'))
  await act(async () => {})
  expect(calls.filter((call) => call.key === 'PATCH /api/account').map((call) => call.body)).toEqual([{ locale: 'it' }])
})

test('when the language cannot be saved, the interface keeps it and says why', async () => {
  const user = userEvent.setup()
  mockApi({ ...signedIn, 'PATCH /api/account': () => json({ code: 'RATE_LIMITED' }, 429) })
  renderApp('/members')
  await screen.findByRole('heading', { level: 1, name: 'Members' })
  await user.click(screen.getByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('menuitemradio', { name: 'Italiano' }))
  // In the language that was just chosen.
  await waitFor(() => expect(screen.getByRole('region', { name: 'Notifiche' })).toHaveTextContent('troppi tentativi'))
  expect(screen.getByRole('heading', { level: 1, name: 'Membri' })).toBeInTheDocument()
})

test('a language chosen on the sign-in page stays after sign-in, and is saved', async () => {
  const user = userEvent.setup()
  mockApi(signedOut)
  const { unmount } = renderApp('/sign-in')
  await user.click(await screen.findByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('menuitemradio', { name: 'Italiano' }))
  // An identity provider is another site: the app is left, and loaded again on the way back.
  unmount()

  const { calls } = mockApi({
    ...signedIn,
    ...homeAnswers(),
    'PATCH /api/account': () => json({ user: { ...ada, locale: 'it' } }),
  })
  renderApp('/')
  await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({ body: { locale: 'it' } })))
  await screen.findByRole('heading', { level: 1 })
  expect(i18n.language).toBe('it')
})

test.each([
  ['SSO_REQUIRED', 'This company requires single sign-on. Sign in through its identity provider.'],
  ['SSO_SESSION_OTHER_COMPANY', 'You signed in through the identity provider of another company.'],
])('a company that answers %s says so in place of the page', async (code, message) => {
  const user = userEvent.setup()
  const { calls } = mockApi({
    ...sessionOf(),
    ...inCompanies(ACME, BRAVO),
    'GET /api/companies/current': () => json({ code }, 403),
  })
  const { location } = renderApp('/members')
  const main = await screen.findByRole('main')
  expect(await within(main).findByRole('alert')).toHaveTextContent(message)
  expect(within(main).queryByRole('heading', { name: 'Members' })).not.toBeInTheDocument()
  // The other companies stay within reach.
  expect(screen.getByRole('combobox', { name: 'Company' })).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  // The sign-in page opens although the person is signed in, and brings them back.
  await user.click(within(main).getByRole('link', { name: 'Sign in again' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
  expect(location()).toBe('/sign-in?again=1&return_to=%2Fmembers')
  expect(keysOf(calls)).not.toContain('POST /api/session/sign-out')
})

test('a company that the person was removed from gives way to another one, and says so', async () => {
  const user = userEvent.setup()
  let companies = [ACME, BRAVO]
  sessionStorage.setItem('reimbear.company', BRAVO.id)
  mockApi({
    ...sessionOf(),
    ...PAGES,
    'GET /api/companies': () => json({ companies }),
    'GET /api/companies/current': (_, request) =>
      request.headers.get('x-company-id') === ACME.id ? NOT_FOUND() : json(DETAILS),
  })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  companies = [BRAVO]
  await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Acme')

  const messages = screen.getByRole('region', { name: 'Notifications' })
  await waitFor(() => expect(messages).toHaveTextContent('You are no longer a member of this company.'))
  expect(messages).toHaveTextContent('Acme')
  expect(await screen.findByRole('heading', { level: 1, name: 'Activity' })).toBeInTheDocument()
  expect(linksOf(screen.getByRole('navigation'))).not.toContain('Members')
  expect(screen.queryByRole('combobox', { name: 'Company' })).not.toBeInTheDocument()
  expect(sessionStorage.getItem('reimbear.company')).toBe(BRAVO.id)
})

test.each([
  ['500', () => json({ code: 'INTERNAL' }, 500), 'Something went wrong.'],
  ['404, although the person is still a member', NOT_FOUND, 'This no longer exists'],
])('a company that answers %s shows no page until it is asked again', async (_, refusal, message) => {
  const user = userEvent.setup()
  let up = false
  mockApi({ ...signedIn, 'GET /api/companies/current': () => (up ? json(DETAILS) : refusal()) })
  renderApp('/members')
  const main = await screen.findByRole('main')
  expect(await within(main).findByRole('heading', { level: 1, name: 'Reimbear cannot be reached' })).toBeInTheDocument()
  expect(main).toHaveTextContent(message)
  expect(within(main).queryByRole('heading', { name: 'Members' })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  up = true
  await user.click(within(main).getByRole('button', { name: 'Try again' }))
  expect(await within(main).findByRole('heading', { level: 1, name: 'Members' })).toBeInTheDocument()
})

test('someone who is removed while a page is open goes to another company, whichever request tells', async () => {
  let companies = [ACME, BRAVO]
  const { calls } = mockApi({
    ...sessionOf(),
    ...inCompanies(),
    'GET /api/companies': () => json({ companies }),
    'GET /api/members': NOT_FOUND,
  })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  expect(linksOf(screen.getByRole('navigation'))).toContain('Members')

  companies = [BRAVO]
  // As a page does that asks for several things at once.
  await act(async () => void (await Promise.all([api.GET('/api/members'), api.GET('/api/members')])))
  const messages = screen.getByRole('region', { name: 'Notifications' })
  await waitFor(() => expect(messages).toHaveTextContent('You are no longer a member of this company.'))
  expect(within(messages).getAllByRole('listitem')).toHaveLength(1)
  expect(linksOf(screen.getByRole('navigation'))).not.toContain('Members')
  await waitFor(() =>
    expect(calls).toContainEqual(expect.objectContaining({ key: 'GET /api/companies/current', company: BRAVO.id })),
  )
  expect(await screen.findByRole('heading', { level: 1, name: 'Activity' })).toBeInTheDocument()
  expect(keysOf(calls).filter((key) => key === 'GET /api/companies')).toHaveLength(2)
})

test('someone who is removed from their only company keeps their account, and no menu of that company', async () => {
  let companies = [ACME]
  mockApi({ ...signedIn, 'GET /api/companies': () => json({ companies }), 'GET /api/members': NOT_FOUND })
  renderApp('/account')
  await screen.findByRole('heading', { level: 1, name: 'Account' })
  companies = []
  await act(async () => void (await api.GET('/api/members')))
  await waitFor(() => expect(linksOf(screen.getByRole('navigation'))).toEqual(['Account']))
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('You are no longer a member')
  expect(sessionStorage.getItem('reimbear.company')).toBeNull()
})

test('someone who loses a role while a page is open loses its pages in the menu', async () => {
  let companies = [ACME]
  mockApi({
    ...signedIn,
    'GET /api/companies': () => json({ companies }),
    'GET /api/members': () => json({ code: 'FORBIDDEN' }, 403),
  })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  companies = [{ ...ACME, roles: ['accountant'] }]
  await act(async () => void (await api.GET('/api/members')))
  await waitFor(() => expect(linksOf(screen.getByRole('navigation'))).not.toContain('Members'))
  expect(screen.getByRole('heading', { level: 1, name: 'Activity' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Notifications' })).not.toHaveTextContent('no longer a member')
})

test('when the companies cannot be read again after a refusal, the page stays', async () => {
  let up = true
  const { calls } = mockApi({
    ...signedIn,
    'GET /api/companies': () => (up ? json({ companies: [ACME] }) : new Response('', { status: 502 })),
    'GET /api/members': NOT_FOUND,
  })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  up = false
  await act(async () => void (await api.GET('/api/members')))
  await waitFor(() => expect(keysOf(calls).filter((key) => key === 'GET /api/companies')).toHaveLength(2))
  await act(async () => {})
  expect(screen.getByRole('heading', { level: 1, name: 'Activity' })).toBeInTheDocument()
})

test('when someone else has signed in, the tab becomes theirs as soon as the person comes back to it', async () => {
  let now: object = { ...sessionOf(), ...inCompanies(ACME, { ...BRAVO, id: 'c' }) }
  const answer = (key: string) => () => (now as Record<string, () => Response>)[key]?.() ?? NOT_FOUND()
  const { calls } = mockApi({
    ...setUp,
    ...PAGES,
    'GET /api/session': answer('GET /api/session'),
    'GET /api/companies': answer('GET /api/companies'),
    'GET /api/companies/current': () => json(DETAILS),
  })
  renderApp('/activity')
  await screen.findByRole('heading', { level: 1, name: 'Activity' })
  expect(screen.getByRole('button', { name: 'Account of Ada Admin' })).toBeInTheDocument()

  now = { ...sessionOf({ ...bob, locale: 'fr' }), ...inCompanies(BRAVO) }
  act(() => void window.dispatchEvent(new Event('focus')))
  expect(await screen.findByRole('heading', { level: 1, name: 'Activité' })).toBeInTheDocument()
  expect(document.body).toHaveTextContent('Bob Beta')
  expect(document.body).not.toHaveTextContent('Ada Admin')
  expect(screen.queryByRole('combobox', { name: 'Entreprise' })).not.toBeInTheDocument()
  expect(sessionStorage.getItem('reimbear.company')).toBe(BRAVO.id)
  // Nobody was removed, and nobody chose a language.
  expect(document.body).not.toHaveTextContent('Vous n’êtes plus membre')
  expect(keysOf(calls)).not.toContain('PATCH /api/account')
})

test('signing out leads to sign-in', async () => {
  const user = userEvent.setup()
  let ended = false
  mockApi({
    ...signedIn,
    'GET /api/session': () => (ended ? signedOut : signedIn)['GET /api/session'](),
    'POST /api/session/sign-out': () => {
      ended = true
      return new Response(null, { status: 204 })
    },
  })
  const { location } = renderApp('/account')
  await user.click(await screen.findByRole('button', { name: 'Account of Ada Admin' }))
  await user.click(screen.getByRole('menuitem', { name: 'Sign out' }))
  await waitFor(() => expect(location()).toBe('/sign-in?return_to=%2Faccount'))
})

test('a session that ends while the app is open leads to sign-in', async () => {
  let ended = false
  mockApi({
    ...signedIn,
    'GET /api/session': () => (ended ? signedOut : signedIn)['GET /api/session'](),
    'GET /api/companies/current': () => {
      ended = true
      return json({ code: 'UNAUTHENTICATED' }, 401)
    },
  })
  const { location } = renderApp('/members')
  await waitFor(() => expect(location()).toBe('/sign-in?return_to=%2Fmembers'))
})

test('a server that does not answer is said to be out of reach, and can be tried again', async () => {
  const user = userEvent.setup()
  let up = false
  mockApi({
    ...signedOut,
    'GET /api/setup': () => (up ? setUp['GET /api/setup']() : new Response('', { status: 502 })),
  })
  renderApp('/sign-in')
  expect(await screen.findByRole('heading', { level: 1, name: 'Reimbear cannot be reached' })).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  up = true
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
})

test.each([
  ['/members', 'Members'],
  ['/settings/company', 'Company'],
  ['/settings/sso', 'Single sign-on'],
  ['/activity', 'Activity'],
  ['/account', 'Account'],
])('%s shows its page in the frame', async (address, title) => {
  mockApi(signedIn)
  renderApp(address)
  const main = await screen.findByRole('main')
  expect(await within(main).findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  expect(document.title).toBe(`${title} – Reimbear`)
  expect(screen.getByRole('link', { name: title })).toHaveAttribute('aria-current', 'page')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})
