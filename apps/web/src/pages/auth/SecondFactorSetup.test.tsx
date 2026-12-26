import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ADA, sessionAnswers } from '../../../test/session-answers.ts'

const owes = { user: ADA, next: 'second-factor-setup' } as const
const SETUP = 'POST /api/second-factor/setup'
const CONFIRM = 'POST /api/second-factor/confirm'
const ADDRESS = '/sign-in/second-factor/setup?return_to=%2Fmembers'
const secret = () => json({ uri: 'otpauth://totp/Reimbear:ada?secret=JBSWY3DPEHPK3PXP', secret: 'JBSWY3DPEHPK3PXP' })
const CODES = Array.from({ length: 10 }, (_, index) => `BEAR-PAWS-TREE-000${index}`)

async function reachTheCodes() {
  const { become, answers } = sessionAnswers(owes)
  const { calls } = mockApi({
    ...answers,
    [SETUP]: secret,
    [CONFIRM]: () => {
      become({ user: ADA, next: null })
      return json({ recoveryCodes: CODES })
    },
  })
  const app = renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  await screen.findByRole('heading', { level: 1, name: 'Save your recovery codes' })
  return { ...app, calls }
}

test('the secret is shown as a picture and as a text, and asked for once', async () => {
  const { calls } = mockApi({ ...sessionAnswers(owes).answers, [SETUP]: secret })
  renderApp(ADDRESS)
  expect(await screen.findByRole('img', { name: 'QR code to scan with your authenticator app' })).toBeInTheDocument()
  expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument()
  expect(calls.filter(({ key }) => key === SETUP)).toHaveLength(1)
})

test('the recovery codes must be saved before going on', async () => {
  const { container, location } = await reachTheCodes()
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(CODES)
  expect(await axeViolations(container, { wholePage: true })).toEqual([])
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(CODES[0])
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox', { name: 'I have saved these codes' }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(location()).toBe('/members'))
})

test('the recovery codes can be copied', async () => {
  await reachTheCodes()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Copy' }))
  expect(await navigator.clipboard.readText()).toBe(CODES.join('\n'))
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('The codes are copied.')
})

test('a browser that refuses the clipboard is no dead end', async () => {
  await reachTheCodes()
  const user = userEvent.setup()
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('refused'))
  await user.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent(
      'Download the codes as a text file',
    ),
  )
})

test('the recovery codes can be downloaded as a text file', async () => {
  await reachTheCodes()
  const files: Blob[] = []
  const pictureAddress = vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
    files.push(file as Blob)
    return 'blob:codes'
  })
  const names: string[] = []
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(`${this.download} ${this.href}`)
  })
  await userEvent.click(screen.getByRole('button', { name: 'Download as a text file' }))
  expect(names).toEqual(['reimbear-recovery-codes.txt blob:codes'])
  expect(await files[0]?.text()).toContain(CODES.join('\n'))
  pictureAddress.mockRestore()
  click.mockRestore()
})

test('a wrong code stays in the field and says what to check', async () => {
  mockApi({
    ...sessionAnswers(owes).answers,
    [SETUP]: secret,
    [CONFIRM]: () => json({ code: 'INVALID_CODE' }, 401),
  })
  renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  expect(await screen.findByText(/Check that the time on your phone is set automatically/)).toBeInTheDocument()
  expect(screen.getByLabelText('Code from your app')).toHaveValue('123456')
  expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument()
})

test('a second tab that was left on the page follows the first one', async () => {
  const { become, answers } = sessionAnswers(owes)
  mockApi({
    ...answers,
    [SETUP]: secret,
    [CONFIRM]: () => {
      become({ user: ADA, next: null })
      return json({ code: 'PASSWORD_SESSION_REQUIRED' }, 403)
    },
  })
  const { location } = renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  await waitFor(() => expect(location()).toBe('/members'))
})

test('a secret that did not arrive can be asked for again', async () => {
  let up = false
  mockApi({
    ...sessionAnswers(owes).answers,
    [SETUP]: () => (up ? secret() : json({ code: 'RATE_LIMITED', retryAfter: 40 }, 429)),
  })
  renderApp(ADDRESS)
  expect(await screen.findByText('Too many attempts. Try again in 40 seconds.')).toBeInTheDocument()
  up = true
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument()
})

test('when another tab made a newer secret, a wrong code offers a new one to scan', async () => {
  let current = 0
  mockApi({
    ...sessionAnswers(owes).answers,
    // The server keeps only the last secret that it gave.
    [SETUP]: () => {
      current += 1
      return json({ uri: `otpauth://totp/Reimbear:ada?secret=KEY${current}`, secret: `KEY${current}` })
    },
    [CONFIRM]: () => (current === 3 ? json({ recoveryCodes: CODES }) : json({ code: 'INVALID_CODE' }, 401)),
  })
  renderApp(ADDRESS)
  await screen.findByText('KEY1')
  expect(screen.queryByRole('button', { name: 'Show a new code to scan' })).not.toBeInTheDocument()
  // The other tab.
  current += 1
  await userEvent.type(screen.getByLabelText('Code from your app'), '123456')
  await userEvent.click(await screen.findByRole('button', { name: 'Show a new code to scan' }))
  expect(await screen.findByText('KEY3')).toBeInTheDocument()
  expect(screen.queryByText('KEY1')).not.toBeInTheDocument()
  expect(screen.getByText(/The entry you added to the app before no longer works/)).toBeInTheDocument()
  expect(screen.getByRole('main')).toHaveFocus()
  expect(screen.getByLabelText('Code from your app')).toHaveValue('')
  await userEvent.type(screen.getByLabelText('Code from your app'), '654321')
  expect(await screen.findByRole('heading', { level: 1, name: 'Save your recovery codes' })).toBeInTheDocument()
})

test('someone in the wrong account can leave the setup', async () => {
  const { become, answers } = sessionAnswers(owes)
  mockApi({
    ...answers,
    [SETUP]: secret,
    'POST /api/session/sign-out': () => {
      become(null)
      return new Response(null, { status: 204 })
    },
  })
  const { location } = renderApp(ADDRESS)
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
  await waitFor(() => expect(location()).toBe('/sign-in?return_to=%2Fmembers'))
})
