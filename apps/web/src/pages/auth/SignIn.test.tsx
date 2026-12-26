import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ADA, sessionAnswers } from '../../../test/session-answers.ts'
import { i18n } from '../../i18n/index.ts'
import { leaveFor } from './leave.ts'

// The test environment cannot go to another site.
vi.mock('./leave.ts', () => ({ leaveFor: vi.fn() }))
const leftFor = () => vi.mocked(leaveFor).mock.lastCall?.[0]

const COMPANY = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const PROVIDER = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e05'
const acmeSso = { companyId: COMPANY, companyName: 'Acme', providerId: PROVIDER, name: 'Acme SSO', kind: 'saml' }
const START = `POST /api/sso/${COMPANY}/${PROVIDER}/start`

async function fillIn(email: string, password = '') {
  await userEvent.type(await screen.findByLabelText('Email'), email)
  if (password) await userEvent.type(screen.getByLabelText('Password'), password)
}
const signIn = () => userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
const discover = () =>
  userEvent.click(screen.getByRole('button', { name: "Sign in with your company's single sign-on" }))

test('a wrong password says so and keeps the address', async () => {
  mockApi({
    ...sessionAnswers(null).answers,
    'POST /api/session/password': () => json({ code: 'INVALID_CREDENTIALS' }, 401),
  })
  renderApp('/sign-in')
  await fillIn('ada@acme.test', 'not the password')
  await signIn()
  await waitFor(() =>
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('The email address or the password is not right.'),
  )
  expect(screen.getByLabelText('Email')).toHaveValue('ada@acme.test')
  expect(screen.getByLabelText('Password')).toHaveValue('not the password')
})

test.each([
  ['second-factor-setup', '/sign-in/second-factor/setup?return_to=%2Fmembers', 'Set up your second factor'],
  ['second-factor', '/sign-in/second-factor?return_to=%2Fmembers', 'Enter your code'],
] as const)('a right password leads to %s, and remembers the page that was wanted', async (next, address, title) => {
  const { become, answers } = sessionAnswers(null)
  const { calls } = mockApi({
    ...answers,
    'POST /api/session/password': () => {
      become({ user: ADA, next })
      return json({ next })
    },
    'POST /api/second-factor/setup': () => json({ uri: 'otpauth://totp/a?secret=b', secret: 'JBSWY3DPEHPK3PXP' }),
  })
  const { location } = renderApp('/sign-in?return_to=%2Fmembers')
  await fillIn('ada@acme.test', 'a long walk home')
  await signIn()
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  expect(location()).toBe(address)
  expect(calls).toContainEqual(
    expect.objectContaining({
      key: 'POST /api/session/password',
      body: { email: 'ada@acme.test', password: 'a long walk home' },
    }),
  )
})

test('a form with nothing in it is not sent, and the first empty field takes the focus', async () => {
  const { calls } = mockApi(sessionAnswers(null).answers)
  renderApp('/sign-in')
  await screen.findByLabelText('Email')
  const before = calls.length
  await signIn()
  expect(screen.getByLabelText('Email')).toBeInvalid()
  expect(screen.getByLabelText('Email')).toHaveFocus()
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Fill in this field.')
  expect(calls).toHaveLength(before)
  await userEvent.type(screen.getByLabelText('Email'), 'a')
  expect(screen.getByLabelText('Email')).not.toHaveAccessibleDescription()
})

test('too many attempts say when to try again', async () => {
  let retryAfter = 40
  mockApi({
    ...sessionAnswers(null).answers,
    'POST /api/session/password': () => json({ code: 'RATE_LIMITED', retryAfter }, 429),
  })
  renderApp('/sign-in')
  await fillIn('ada@acme.test', 'a long walk home')
  await signIn()
  expect(await screen.findByText('Too many attempts. Try again in 40 seconds.')).toBeInTheDocument()
  retryAfter = 601
  await signIn()
  expect(await screen.findByText('Too many attempts. Try again in 11 minutes.')).toBeInTheDocument()
})

test('single sign-on is offered for the domain of the address', async () => {
  const { calls } = mockApi({
    ...sessionAnswers(null).answers,
    'POST /api/sso/discover': () => json({ providers: [acmeSso] }),
    [START]: () => json({ url: 'https://idp.test/authorize' }),
  })
  renderApp('/sign-in')
  await fillIn('ada@acme.test')
  await discover()
  const provider = await screen.findByRole('button', { name: 'Sign in with Acme SSO' })
  expect(provider).toHaveFocus()
  expect(calls.at(-1)).toMatchObject({ key: 'POST /api/sso/discover', body: { email: 'ada@acme.test' } })
  await userEvent.click(provider)
  await waitFor(() => expect(leftFor()).toBe('https://idp.test/authorize'))
  expect(calls.at(-1)).toMatchObject({ key: START, body: { returnTo: '/', locale: 'en' } })
})

test('single sign-on comes back to the page that was wanted, in the language being read', async () => {
  await i18n.changeLanguage('fr')
  const { calls } = mockApi({
    ...sessionAnswers(null).answers,
    'POST /api/sso/discover': () => json({ providers: [acmeSso] }),
    [START]: () => json({ url: 'https://idp.test/authorize' }),
  })
  renderApp('/sign-in?return_to=%2Finvitation')
  await userEvent.type(await screen.findByLabelText('E-mail'), 'ada@acme.test')
  await userEvent.click(screen.getByRole('button', { name: /authentification unique/i }))
  await userEvent.click(await screen.findByRole('button', { name: /Acme SSO/ }))
  await waitFor(() => expect(calls.at(-1)?.body).toEqual({ returnTo: '/invitation', locale: 'fr' }))
})

test('two companies whose providers have one name are told apart', async () => {
  const nordic = { ...acmeSso, companyName: 'Acme Nordic', companyId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0b02' }
  mockApi({
    ...sessionAnswers(null).answers,
    'POST /api/sso/discover': () => json({ providers: [acmeSso, nordic] }),
  })
  renderApp('/sign-in')
  await fillIn('ada@acme.test')
  await discover()
  expect(await screen.findByRole('button', { name: 'Sign in with Acme SSO (Acme)' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Sign in with Acme SSO (Acme Nordic)' })).toBeInTheDocument()
})

test('an address without single sign-on is told so, until another one is typed', async () => {
  mockApi({ ...sessionAnswers(null).answers, 'POST /api/sso/discover': () => json({ providers: [] }) })
  renderApp('/sign-in')
  await fillIn('ada@acme.test')
  await discover()
  expect(await screen.findByText(/^No single sign-on is set up for ada@acme\.test\./)).toBeInTheDocument()
  expect(screen.getByLabelText('Email')).toHaveFocus()
  await userEvent.type(screen.getByLabelText('Email'), 's')
  expect(screen.queryByText(/^No single sign-on/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: "Sign in with your company's single sign-on" })).toBeInTheDocument()
})

test('single sign-on needs the address, and not the password', async () => {
  mockApi(sessionAnswers(null).answers)
  renderApp('/sign-in')
  await screen.findByLabelText('Email')
  await discover()
  expect(screen.getByLabelText('Email')).toHaveFocus()
  expect(screen.getByLabelText('Email')).toBeInvalid()
  expect(screen.getByLabelText('Password')).toBeValid()
})

test.each([
  ['MEMBERSHIP_REMOVED', 'You are no longer a member of this company.'],
  ['INVITATION_OF_ANOTHER_ACCOUNT', 'belongs to another Reimbear account, and so does the invitation sent to it.'],
  ['SAML_REFUSED', "The sign-in through your company's identity provider did not succeed."],
  ['<b>made up</b>', 'Something went wrong.'],
])('a refusal by single sign-on, %s, is said on the page', async (code, message) => {
  mockApi(sessionAnswers(null).answers)
  renderApp(`/sign-in?sso_error=${encodeURIComponent(code)}`)
  await screen.findByLabelText('Email')
  expect(screen.getAllByRole('alert')[0]).toHaveTextContent(message)
})

test('too many sign-ins through a provider say when to try again', async () => {
  mockApi(sessionAnswers(null).answers)
  renderApp('/sign-in?sso_error=RATE_LIMITED&retry_after=40')
  expect(await screen.findByText('Too many attempts. Try again in 40 seconds.')).toBeInTheDocument()
})

test('a refusal by single sign-on keeps the page that was wanted', async () => {
  const { become, answers } = sessionAnswers(null)
  const { calls } = mockApi({
    ...answers,
    'POST /api/sso/discover': () => json({ providers: [acmeSso] }),
    [START]: () => json({ url: 'https://idp.test/authorize' }),
    'POST /api/session/password': () => {
      become({ user: ADA, next: 'second-factor' })
      return json({ next: 'second-factor' })
    },
  })
  const { unmount } = renderApp('/sign-in?return_to=%2Finvitation')
  await fillIn('ada@acme.test')
  await discover()
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in with Acme SSO' }))
  await waitFor(() => expect(calls.at(-1)?.key).toBe(START))
  await waitFor(() => expect(leftFor()).toBe('https://idp.test/authorize'))
  unmount()

  // The provider is another site: the app is loaded again on the way back.
  const { location } = renderApp('/sign-in?sso_error=SAML_REFUSED')
  await waitFor(() => expect(location()).toBe('/sign-in?sso_error=SAML_REFUSED&return_to=%2Finvitation'))
  expect(screen.getAllByRole('alert')[0]).toHaveTextContent('did not succeed')
  await fillIn('ada@acme.test', 'a long walk home')
  await signIn()
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor?return_to=%2Finvitation'))
})

test('a refusal by single sign-on is said to someone who was signed in already', async () => {
  mockApi(sessionAnswers({ user: ADA, next: null }).answers)
  const { location } = renderApp('/sign-in?sso_error=MEMBERSHIP_REMOVED')
  expect(await screen.findByText(/^You are no longer a member of this company/)).toBeInTheDocument()
  expect(location()).toBe('/sign-in?sso_error=MEMBERSHIP_REMOVED')
})

test('someone who is signed in can sign in again, and forgot their password is one press away', async () => {
  mockApi(sessionAnswers({ user: ADA, next: null }).answers)
  const { location } = renderApp('/sign-in?again=1&return_to=%2Fmembers')
  await userEvent.click(await screen.findByRole('link', { name: 'Forgot your password?' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Forgot your password?' })).toBeInTheDocument()
  // The way back is to the same page, which still knows where to go afterwards.
  await userEvent.click(screen.getByRole('link', { name: 'Back to sign in' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
  expect(location()).toBe('/sign-in?again=1&return_to=%2Fmembers')
})
