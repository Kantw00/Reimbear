import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { accountOfAda, ada, elsewhere, signedInThroughSso } from '../../../test/acme-answers.ts'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp as renderAt } from '../../../test/render-app.tsx'

const messages = () => screen.getByRole('region', { name: 'Notifications' })
const changes = (calls: { key: string; body: unknown }[]) =>
  calls.filter(({ key }) => !key.startsWith('GET')).map(({ key, body }) => [key, body])
const nothing = () => new Response(null, { status: 204 })
const inDialog = () => within(screen.getByRole('dialog'))

test('an SSO session offers no password and no second-factor action', async () => {
  mockApi({ ...signedInThroughSso })
  renderAt('/account')
  await screen.findByRole('heading', { level: 1, name: 'Account' })
  expect(screen.queryByRole('button', { name: 'Change password' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /recovery codes|Set up again/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Your name' })).not.toBeInTheDocument()
  expect(screen.getByText("Your company's identity provider manages how you sign in.")).toBeInTheDocument()
  expect(await screen.findByRole('row', { name: /Single sign-on/ })).toBeInTheDocument()
})

test('the name is saved, and the frame shows the new one', async () => {
  let name = ada.name
  const { calls } = mockApi({
    ...accountOfAda,
    'GET /api/session': async () => {
      const session = await accountOfAda['GET /api/session']().json()
      return json({ ...session, user: { ...session.user, name } })
    },
    'PATCH /api/account': (body) => {
      name = (body as { name: string }).name
      return json({ user: {} })
    },
  })
  renderAt('/account')
  const field = await screen.findByRole('textbox', { name: 'Your name' })
  await userEvent.clear(field)
  await userEvent.type(field, 'Ada Lovelace')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('button', { name: 'Account of Ada Lovelace' })).toBeInTheDocument()
  expect(messages()).toHaveTextContent('Your name is saved.')
  expect(changes(calls)).toEqual([['PATCH /api/account', { name: 'Ada Lovelace' }]])
})

test('a new password is explained field by field, then saved', async () => {
  const refusals = [
    json({ code: 'INVALID_CREDENTIALS' }, 401),
    json({ code: 'WEAK_PASSWORD', reason: 'too-short' }, 422),
    nothing(),
  ]
  const { calls } = mockApi({ ...accountOfAda, 'POST /api/account/password': () => refusals.shift() ?? nothing() })
  renderAt('/account')
  await userEvent.click(await screen.findByRole('button', { name: 'Change password' }))
  const [current, next] = [inDialog().getByLabelText('Current password'), inDialog().getByLabelText('New password')]
  const send = () => userEvent.click(inDialog().getByRole('button', { name: 'Change the password' }))
  await userEvent.type(current, 'the present password')
  await userEvent.type(next, 'short')
  await send()
  await waitFor(() => expect(current).toHaveAccessibleDescription(/This is not your current password/))
  await send()
  await waitFor(() => expect(next).toHaveAccessibleDescription(/This password is too short/))
  expect(current).not.toHaveAccessibleDescription(/This is not your current password/)
  await send()
  await waitFor(() => expect(messages()).toHaveTextContent('Your password is changed.'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(changes(calls).at(-1)).toEqual([
    'POST /api/account/password',
    { currentPassword: 'the present password', newPassword: 'short' },
  ])
})

test('too many wrong passwords say how long to wait', async () => {
  const refused = () => json({ code: 'RATE_LIMITED', retryAfter: 700 }, 429)
  mockApi({ ...accountOfAda, 'POST /api/account/recovery-codes': refused })
  renderAt('/account')
  await userEvent.click(await screen.findByRole('button', { name: 'Get new recovery codes' }))
  await userEvent.type(inDialog().getByLabelText('Password'), 'the present password')
  await userEvent.click(inDialog().getByRole('button', { name: 'Get new codes' }))
  expect(await inDialog().findByText('Too many attempts. Try again in 12 minutes.')).toBeInTheDocument()
})

const CODES = Array.from({ length: 10 }, (_, index) => `CODE-NUMBER-${index}`)

test('new recovery codes are shown once, until the person has saved them', async () => {
  mockApi({ ...accountOfAda, 'POST /api/account/recovery-codes': () => json({ recoveryCodes: CODES }) })
  renderAt('/account')
  await userEvent.click(await screen.findByRole('button', { name: 'Get new recovery codes' }))
  await userEvent.type(inDialog().getByLabelText('Password'), 'the present password')
  await userEvent.click(inDialog().getByRole('button', { name: 'Get new codes' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Save your recovery codes' })).toHaveFocus()
  for (const code of CODES) expect(screen.getByText(code)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox', { name: 'I have saved these codes' }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Account' })).toBeInTheDocument()
  expect(screen.queryByText(CODES[0] as string)).not.toBeInTheDocument()
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(CODES[0])
})

test('starting the second factor again leads to its setup', async () => {
  let next: string | null = null
  mockApi({
    ...accountOfAda,
    'GET /api/session': async () => json({ ...(await accountOfAda['GET /api/session']().json()), next }),
    'POST /api/account/second-factor/reset': () => {
      next = 'second-factor-setup'
      return json({ next })
    },
    'POST /api/second-factor/setup': () => json({ secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Reimbear' }),
  })
  const { location } = renderAt('/account')
  await userEvent.click(await screen.findByRole('button', { name: 'Set up again' }))
  await userEvent.type(inDialog().getByLabelText('Password'), 'the present password')
  await userEvent.click(inDialog().getByRole('button', { name: 'Start again' }))
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor/setup'))
})

test('another session can be ended, and this one is only named', async () => {
  const { calls } = mockApi({ ...accountOfAda, [`DELETE /api/account/sessions/${elsewhere.id}`]: nothing })
  renderAt('/account')
  const current = await screen.findByRole('row', { name: /Password and code/ })
  expect(current).toHaveTextContent('This session')
  const end = screen.getAllByRole('button', { name: /^End the session of/ })
  expect(end).toHaveLength(1)
  await userEvent.click(end[0] as HTMLElement)
  await waitFor(() => expect(messages()).toHaveTextContent('The session is ended.'))
  expect(changes(calls)).toEqual([[`DELETE /api/account/sessions/${elsewhere.id}`, undefined]])
})

test('signing out everywhere leads to the sign-in page', async () => {
  let isOpen = true
  mockApi({
    ...accountOfAda,
    'GET /api/session': () => (isOpen ? accountOfAda['GET /api/session']() : json({ code: 'UNAUTHENTICATED' }, 401)),
    'POST /api/session/sign-out-everywhere': () => {
      isOpen = false
      return nothing()
    },
  })
  const { location } = renderAt('/account')
  await userEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere' }))
  await waitFor(() => expect(location()).toMatch(/^\/sign-in/))
})

test('what Reimbear knows of the person is downloaded with one button, which says what is in the file', async () => {
  const saved: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
  const answers = [
    () => json({ code: 'RATE_LIMITED' }, 429),
    () => new Response('zip', { headers: { 'content-disposition': 'attachment; filename="personal-data.zip"' } }),
  ]
  const { calls } = mockApi({ ...accountOfAda, 'POST /api/privacy/export': () => answers.shift()?.() ?? nothing() })
  renderAt('/account')
  const button = await screen.findByRole('button', { name: 'Download your data' })
  expect(screen.getByText(/^What Reimbear knows of you at Acme/)).toBeInTheDocument()
  expect(screen.getByText(/each receipt as you sent it/)).toBeInTheDocument()
  expect(screen.getByText(/the whole number of your accounts are not in it/)).toBeInTheDocument()
  await userEvent.click(button)
  await waitFor(() => expect(messages()).toHaveTextContent(/too many attempts/))
  expect(saved).toEqual([])
  await userEvent.click(button)
  await waitFor(() => expect(saved).toEqual(['personal-data.zip']))
  expect(changes(calls)).toHaveLength(2)
})

test('someone without a company has no data of one to download', async () => {
  mockApi({ ...accountOfAda, 'GET /api/companies': () => json({ companies: [] }) })
  renderAt('/account')
  await screen.findByRole('heading', { level: 1, name: 'Account' })
  expect(screen.queryByRole('button', { name: 'Download your data' })).not.toBeInTheDocument()
})
