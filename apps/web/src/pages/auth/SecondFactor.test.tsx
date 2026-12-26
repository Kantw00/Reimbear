import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ADA, sessionAnswers } from '../../../test/session-answers.ts'

const owes = { user: ADA, next: 'second-factor' } as const
const TOTP = 'POST /api/session/second-factor'
const RECOVERY = 'POST /api/session/recovery-code'
const ADDRESS = '/sign-in/second-factor?return_to=%2Fmembers'

test('the last digit sends the code, and opens the page that was wanted', async () => {
  const { become, answers } = sessionAnswers(owes)
  const { calls } = mockApi({
    ...answers,
    [TOTP]: () => {
      become({ user: ADA, next: null })
      return json({ next: null })
    },
  })
  const { location } = renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  await waitFor(() => expect(location()).toBe('/members'))
  expect(calls.filter(({ key }) => key === TOTP).map(({ body }) => body)).toEqual([{ code: '123456' }])
})

test('a wrong code stays in the field, which takes the focus back', async () => {
  const { calls } = mockApi({ ...sessionAnswers(owes).answers, [TOTP]: () => json({ code: 'INVALID_CODE' }, 401) })
  renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  expect(await screen.findByText(/^This code is not right\. Type the one your app shows now/)).toBeInTheDocument()
  const field = screen.getByLabelText('Code from your app')
  expect(field).toHaveValue('123456')
  expect(field).toBeEnabled()
  expect(field).toHaveFocus()
  await userEvent.type(field, '{Backspace}7')
  await waitFor(() => expect(calls.at(-1)?.body).toEqual({ code: '123457' }))
})

test('after a wrong code, the next digits are those of a new one', async () => {
  const { calls } = mockApi({ ...sessionAnswers(owes).answers, [TOTP]: () => json({ code: 'INVALID_CODE' }, 401) })
  renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  await screen.findByText(/^This code is not right/)
  await userEvent.keyboard('6')
  expect(screen.getByLabelText('Code from your app')).toHaveValue('6')
  await userEvent.keyboard('54321')
  await waitFor(() => expect(calls.at(-1)?.body).toEqual({ code: '654321' }))
})

test('a code that did not reach the server can be sent again with the Enter key', async () => {
  let up = false
  const { calls } = mockApi({
    ...sessionAnswers(owes).answers,
    [TOTP]: () => (up ? json({ code: 'INVALID_CODE' }, 401) : new Response('', { status: 502 })),
  })
  renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  expect(await screen.findByText(/^Something went wrong/)).toBeInTheDocument()
  up = true
  await userEvent.type(screen.getByLabelText('Code from your app'), '{Enter}')
  expect(await screen.findByText(/^This code is not right/)).toBeInTheDocument()
  expect(calls.filter(({ key }) => key === TOTP)).toHaveLength(2)
})

test('a session that ended meanwhile leads to sign-in, and says why', async () => {
  const { become, answers } = sessionAnswers(owes)
  mockApi({
    ...answers,
    [TOTP]: () => {
      become(null)
      return json({ code: 'UNAUTHENTICATED' }, 401)
    },
  })
  const { location } = renderApp(ADDRESS)
  await userEvent.type(await screen.findByLabelText('Code from your app'), '123456')
  await waitFor(() => expect(location()).toBe('/sign-in?return_to=%2Fmembers'))
  expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('Your session has ended.')
})

async function signInWithRecoveryCode() {
  const { become, answers } = sessionAnswers(owes)
  const { calls } = mockApi({
    ...answers,
    [RECOVERY]: () => {
      become({ user: ADA, next: null })
      return json({ next: null })
    },
  })
  const app = renderApp(ADDRESS)
  await userEvent.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }))
  expect(screen.getByRole('heading', { level: 1, name: 'Enter a recovery code' })).toBeInTheDocument()
  expect(screen.getByLabelText('Recovery code')).toHaveFocus()
  await userEvent.type(screen.getByLabelText('Recovery code'), 'bear-paws-tree-fern')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('heading', { level: 1, name: 'You are signed in' })
  expect(calls.find(({ key }) => key === RECOVERY)?.body).toEqual({ code: 'bear-paws-tree-fern' })
  return app
}

test('a recovery code signs in, and the account page is proposed to set the second factor up again', async () => {
  const { location } = await signInWithRecoveryCode()
  expect(screen.getByText('Is your phone lost?').closest('[role=alert]')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Set up the second factor again' }))
  await waitFor(() => expect(location()).toBe('/account'))
})

test('after a recovery code, the person can also go on to the page they wanted', async () => {
  const { location } = await signInWithRecoveryCode()
  await userEvent.click(screen.getByRole('button', { name: 'Continue to Reimbear' }))
  await waitFor(() => expect(location()).toBe('/members'))
})

test('a wrong recovery code says so and stays, and the code of the app is one press away', async () => {
  mockApi({ ...sessionAnswers(owes).answers, [RECOVERY]: () => json({ code: 'INVALID_CODE' }, 401) })
  renderApp(ADDRESS)
  await userEvent.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }))
  await userEvent.type(screen.getByLabelText('Recovery code'), 'seed{Enter}')
  expect(await screen.findByText(/^This recovery code is not right/)).toBeInTheDocument()
  expect(screen.getByLabelText('Recovery code')).toHaveValue('seed')
  await userEvent.click(screen.getByRole('button', { name: 'Use the code from your app' }))
  expect(screen.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeInTheDocument()
  expect(screen.getByLabelText('Code from your app')).toBeValid()
})

test('the proposal to set the second factor up again stays when the person comes back to the window', async () => {
  const { location } = await signInWithRecoveryCode()
  act(() => void window.dispatchEvent(new Event('focus')))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(screen.getByText('Is your phone lost?')).toBeInTheDocument()
  expect(location()).toBe('/sign-in/second-factor?recovered=1&return_to=%2Fmembers')
})

test.each([
  ['the code of the app', null],
  ['a recovery code', 'Use a recovery code instead'],
])('someone who has not got %s can sign in with another account', async (_, swap) => {
  const { become, answers } = sessionAnswers(owes)
  mockApi({
    ...answers,
    'POST /api/session/sign-out': () => {
      become(null)
      return new Response(null, { status: 204 })
    },
  })
  const { location } = renderApp(ADDRESS)
  await screen.findByLabelText('Code from your app')
  if (swap) {
    await userEvent.click(screen.getByRole('button', { name: swap }))
    expect(screen.getByRole('main')).toHaveTextContent('Ask an administrator of your company')
  }
  await userEvent.click(screen.getByRole('button', { name: 'Sign in with another account' }))
  await waitFor(() => expect(location()).toBe('/sign-in?return_to=%2Fmembers'))
})

test('a sign-out that fails is said, and the page stays', async () => {
  mockApi({
    ...sessionAnswers(owes).answers,
    'POST /api/session/sign-out': () => new Response('', { status: 502 }),
  })
  const { location } = renderApp(ADDRESS)
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('Something went wrong'),
  )
  expect(location()).toBe(ADDRESS)
})
