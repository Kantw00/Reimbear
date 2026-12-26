import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ACME, ADA, sessionAnswers } from '../../../test/session-answers.ts'

const INSPECT = 'POST /api/invitations/inspect'
const ACCEPT = 'POST /api/invitations/accept'
const TOKEN = 'the-token-of-the-link'
const LINK = `/invitation#company=${ACME.id}&token=${TOKEN}`
const invited = { companyName: 'Acme', email: ADA.email, accountExists: false }
const signedIn = { user: ADA, next: null }

const stored = () => JSON.stringify({ ...localStorage, ...sessionStorage })
const gone = () => json({ code: 'INVITATION_GONE' }, 410)
const title = (name: string) => screen.findByRole('heading', { level: 1, name })

test('a new person makes an account, then sets up the second factor', async () => {
  const { become, answers } = sessionAnswers(null)
  const { calls } = mockApi({
    ...answers,
    [INSPECT]: () => json(invited),
    [ACCEPT]: () => {
      become({ user: ADA, next: 'second-factor-setup' })
      return json({ next: 'second-factor-setup' })
    },
    'POST /api/second-factor/setup': () => json({ uri: 'otpauth://totp/a?secret=b', secret: 'JBSWY3DPEHPK3PXP' }),
  })
  const { router, location } = renderApp(LINK)
  await title('Join Acme')
  expect(screen.getByRole('main')).toHaveTextContent('ada@acme.test')
  // The secret leaves the address, and waits in this tab.
  expect(router.state.location.hash).toBe('')
  expect(stored()).toContain(TOKEN)

  await userEvent.type(screen.getByLabelText('Your name'), 'Ada Admin')
  await userEvent.type(screen.getByLabelText('Password'), 'a long walk home')
  await userEvent.click(screen.getByRole('button', { name: 'Join Acme' }))
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor/setup'))
  expect(calls.find(({ key }) => key === ACCEPT)?.body).toEqual({
    companyId: ACME.id,
    token: TOKEN,
    email: ADA.email,
    name: 'Ada Admin',
    password: 'a long walk home',
    locale: 'en',
  })
  expect(stored()).not.toContain(TOKEN)
})

test('a person who has an account signs in and comes back, and the way there holds no secret', async () => {
  const answers = { [INSPECT]: () => json({ ...invited, accountExists: true }) }
  mockApi({ ...sessionAnswers(null).answers, ...answers })
  const { unmount } = renderApp(LINK)
  const link = await screen.findByRole('link', { name: 'Sign in to join Acme' })
  expect(link).toHaveAttribute('href', '/sign-in?return_to=%2Finvitation')
  expect(stored()).toContain(TOKEN)
  unmount()

  // An identity provider is another site: the app is left, and loaded again on the way back.
  let companies: object[] = []
  const { calls } = mockApi({
    ...sessionAnswers(signedIn).answers,
    'GET /api/companies': () => json({ companies }),
    ...answers,
    [ACCEPT]: () => {
      companies = [ACME]
      return json({ next: null })
    },
  })
  const { location } = renderApp('/invitation')
  await title('Join Acme')
  expect(screen.getByRole('main')).toHaveTextContent('You are signed in as Ada Admin, ada@acme.test.')
  await userEvent.click(screen.getByRole('button', { name: 'Join Acme' }))
  await waitFor(() => expect(location()).toBe('/'))
  expect(calls.find(({ key }) => key === ACCEPT)?.body).toEqual({
    companyId: ACME.id,
    token: TOKEN,
    email: ADA.email,
  })
  // The tab works in the company that was joined.
  expect(sessionStorage.getItem('reimbear.company')).toBe(ACME.id)
  expect(stored()).not.toContain(TOKEN)
})

test.each([null, signedIn])('someone without a password asks for a link to choose one: %o', async (visitor) => {
  let answer = () => json({ code: 'RATE_LIMITED', retryAfter: 40 }, 429)
  const { answers } = sessionAnswers(visitor)
  const { calls } = mockApi({
    ...answers,
    // From the provider of another company, which opens nothing here.
    ...(visitor && { 'GET /api/session': () => json({ ...visitor, method: 'saml', ssoCompanyId: 'another' }) }),
    [INSPECT]: () => json({ ...invited, accountExists: true, needsPassword: true }),
    'POST /api/invitations/password-link': () => answer(),
  })
  renderApp(LINK)
  await title('Join Acme')
  const main = screen.getByRole('main')
  expect(main).toHaveTextContent('To join Acme too, first choose a password.')
  const send = screen.getByRole('button', { name: 'Send me a link to choose a password' })
  await userEvent.click(send)
  expect(await screen.findByText('Too many attempts. Try again in 40 seconds.')).toBeInTheDocument()
  answer = () => json({ ok: true })
  await userEvent.click(send)
  expect(await screen.findByText(/^A link is on its way to ada@acme.test/)).toBeInTheDocument()
  expect(calls.at(-1)?.body).toEqual({ companyId: ACME.id, token: TOKEN })
  // The invitation waits in this tab for the way back.
  expect(screen.getByRole('link', { name: 'Sign in to join Acme' })).toHaveAttribute(
    'href',
    '/sign-in?return_to=%2Finvitation',
  )
  expect(stored()).toContain(TOKEN)
})

test('an invitation that no longer works says whom to ask, and is forgotten', async () => {
  mockApi({ ...sessionAnswers(null).answers, [INSPECT]: gone })
  renderApp(LINK)
  await title('This invitation no longer works')
  expect(screen.getByRole('main')).toHaveTextContent('Ask the administrator of your company to send you a new one.')
  expect(stored()).not.toContain(TOKEN)
})

test('an invitation cancelled while the form was filled in says the same', async () => {
  mockApi({ ...sessionAnswers(null).answers, [INSPECT]: () => json(invited), [ACCEPT]: gone })
  renderApp(LINK)
  await userEvent.type(await screen.findByLabelText('Your name'), 'Ada Admin')
  await userEvent.type(screen.getByLabelText('Password'), 'a long walk home{Enter}')
  await title('This invitation no longer works')
  expect(stored()).not.toContain(TOKEN)
})

test('someone signed in with another address can sign out and go on', async () => {
  const { become, answers } = sessionAnswers({ user: { ...ADA, email: 'bob@bravo.test' }, next: null })
  mockApi({
    ...answers,
    [INSPECT]: () => json(invited),
    'POST /api/session/sign-out': () => {
      become(null)
      return new Response(null, { status: 204 })
    },
  })
  renderApp(LINK)
  await title('Join Acme')
  expect(screen.getByRole('main')).toHaveTextContent('This invitation is for ada@acme.test')
  expect(screen.getByRole('main')).toHaveTextContent('bob@bravo.test')
  expect(screen.queryByRole('button', { name: 'Join Acme' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(await screen.findByLabelText('Your name')).toBeInTheDocument()
})

test('one address written in two ways is the same person', async () => {
  const user = { ...ADA, email: 'Ada@Bücher.test' }
  mockApi({
    ...sessionAnswers({ user, next: null }).answers,
    [INSPECT]: () => json({ ...invited, email: 'ada@xn--bcher-kva.test', accountExists: true }),
  })
  renderApp(LINK)
  expect(await screen.findByRole('button', { name: 'Join Acme' })).toBeInTheDocument()
})

test('a session of another company is asked to sign in again', async () => {
  mockApi({
    ...sessionAnswers(signedIn).answers,
    [INSPECT]: () => json({ ...invited, accountExists: true }),
    [ACCEPT]: () => json({ code: 'SSO_SESSION_OTHER_COMPANY' }, 403),
  })
  renderApp(LINK)
  await userEvent.click(await screen.findByRole('button', { name: 'Join Acme' }))
  await screen.findByText(/another company/)
  expect(screen.getByRole('main')).toHaveTextContent('through the identity provider of another company')
  expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute(
    'href',
    '/sign-in?again=1&return_to=%2Finvitation',
  )
})

test('an address that got its account a moment ago signs in instead', async () => {
  mockApi({
    ...sessionAnswers(null).answers,
    [INSPECT]: () => json(invited),
    [ACCEPT]: () => json({ code: 'SIGN_IN_REQUIRED' }, 401),
  })
  renderApp(LINK)
  await userEvent.type(await screen.findByLabelText('Your name'), 'Ada Admin')
  await userEvent.type(screen.getByLabelText('Password'), 'a long walk home{Enter}')
  expect(await screen.findByRole('link', { name: 'Sign in to join Acme' })).toBeInTheDocument()
})

test('a refused password is said on its field', async () => {
  mockApi({
    ...sessionAnswers(null).answers,
    [INSPECT]: () => json(invited),
    [ACCEPT]: () => json({ code: 'WEAK_PASSWORD' }, 422),
  })
  renderApp(LINK)
  await userEvent.type(await screen.findByLabelText('Your name'), 'Ada Admin')
  await userEvent.type(screen.getByLabelText('Password'), 'ada.admin@acme.test{Enter}')
  await waitFor(() =>
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/that is not your email address/),
  )
})

test.each([
  [{ team: 'Sales', approver: 'Mia Keller' }, 'You join the team Sales. Mia Keller approves your expenses.'],
  [{ team: 'Sales', approver: null }, 'You join the team Sales.'],
  [{}, null],
])('the team and its approver are said when the invitation has them: %o', async (placement, line) => {
  mockApi({ ...sessionAnswers(null).answers, [INSPECT]: () => json({ ...invited, ...placement }) })
  renderApp(LINK)
  await title('Join Acme')
  if (line) expect(screen.getByText(line)).toBeInTheDocument()
  else expect(screen.getByRole('main')).not.toHaveTextContent('team')
})

test('an invitation that cannot be read now can be asked for again', async () => {
  let up = false
  mockApi({
    ...sessionAnswers(null).answers,
    [INSPECT]: () => (up ? json(invited) : new Response('', { status: 502 })),
  })
  renderApp(LINK)
  const again = await screen.findByRole('button', { name: 'Try again' })
  up = true
  await userEvent.click(again)
  await title('Join Acme')
})

const OPEN_AGAIN = 'Open the link in the invitation email again.'

test('the page without its link says to open the email again, not that the invitation is over', async () => {
  const { calls } = mockApi(sessionAnswers(null).answers)
  renderApp('/invitation')
  await title('Open your invitation again')
  expect(screen.getByRole('main')).toHaveTextContent(OPEN_AGAIN)
  expect(screen.getByRole('main')).not.toHaveTextContent('Ask the administrator')
  expect(calls.map(({ key }) => key)).not.toContain(INSPECT)
})

test('a link that was cut short says the same', async () => {
  mockApi({ ...sessionAnswers(null).answers, [INSPECT]: () => json({ code: 'INVALID_REQUEST' }, 400) })
  renderApp('/invitation#company=6f1a&token=the')
  await title('Open your invitation again')
  expect(screen.getByRole('main')).toHaveTextContent(OPEN_AGAIN)
})

test('an invitation opened halfway through a sign-in is kept, and waits for the end of it', async () => {
  mockApi({
    ...sessionAnswers({ user: ADA, next: 'second-factor' }).answers,
    [INSPECT]: () => json({ ...invited, accountExists: true }),
  })
  const { location } = renderApp(LINK)
  await userEvent.click(await screen.findByRole('link', { name: 'Sign in to join Acme' }))
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor?return_to=%2Finvitation'))
  expect(stored()).toContain(TOKEN)
})

test('an invitation for someone else, opened halfway through a sign-in, offers to sign out', async () => {
  const { become, answers } = sessionAnswers({ user: { ...ADA, email: 'bob@bravo.test' }, next: 'second-factor' })
  mockApi({
    ...answers,
    [INSPECT]: () => json(invited),
    'POST /api/session/sign-out': () => {
      become(null)
      return new Response(null, { status: 204 })
    },
  })
  renderApp(LINK)
  await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await screen.findByLabelText('Your name')).toBeInTheDocument()
})
