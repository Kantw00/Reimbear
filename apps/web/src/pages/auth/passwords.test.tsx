import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ADA, sessionAnswers } from '../../../test/session-answers.ts'

const { answers } = sessionAnswers(null)
const TOKEN = 'the-token-of-the-link'
const done = () => new Response(null, { status: 204 })

test('a link to choose a new password is asked for, whether or not the address has an account', async () => {
  const { calls } = mockApi({ ...answers, 'POST /api/password/forgot': () => json({ ok: true }) })
  renderApp('/password/forgot')
  await userEvent.type(await screen.findByLabelText('Email'), 'ada@acme.test{Enter}')
  expect(await screen.findByText('If an account has this address, an email is on its way.')).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Check your email' })).toBeInTheDocument()
  expect(screen.getByRole('main')).toHaveFocus()
  expect(calls.at(-1)?.body).toEqual({ email: 'ada@acme.test' })
  await userEvent.click(screen.getByRole('button', { name: 'Use another address' }))
  expect(screen.getByLabelText('Email')).toHaveValue('ada@acme.test')
})

async function choose(password: string, again = password) {
  await userEvent.type(await screen.findByLabelText('New password'), password)
  await userEvent.type(screen.getByLabelText('New password, again'), again)
  await userEvent.click(screen.getByRole('button', { name: 'Change the password' }))
}

test('the reset takes its token from the fragment, which leaves the address at once', async () => {
  const { calls } = mockApi({ ...answers, 'POST /api/password/reset': done })
  const { router, location } = renderApp(`/password/reset#token=${TOKEN}`)
  await screen.findByLabelText('New password')
  await waitFor(() => expect(router.state.location.hash).toBe(''))
  expect(location()).toBe('/password/reset')
  await choose('a long walk home')
  expect(await screen.findByRole('heading', { level: 1, name: 'Your password is changed' })).toBeInTheDocument()
  expect(calls.at(-1)?.body).toEqual({ token: TOKEN, password: 'a long walk home' })
  expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/sign-in')
})

test('the skip link does not take the token away, and a new link opened in the tab takes its place', async () => {
  const { calls } = mockApi({
    ...answers,
    'POST /api/password/reset': (body) =>
      (body as { token: string }).token === 'newer' ? done() : json({ code: 'INVALID_TOKEN' }, 400),
  })
  const { router } = renderApp(`/password/reset#token=${TOKEN}`)
  await screen.findByLabelText('New password')
  await act(() => router.navigate('/password/reset#main'))
  await choose('a long walk home')
  expect(calls.at(-1)?.body).toMatchObject({ token: TOKEN })
  expect(await screen.findByRole('heading', { level: 1, name: 'This link no longer works' })).toBeInTheDocument()
  await act(() => router.navigate('/password/reset#token=newer'))
  await choose('a long walk home')
  expect(await screen.findByRole('heading', { level: 1, name: 'Your password is changed' })).toBeInTheDocument()
})

test('two passwords that differ are not sent', async () => {
  const { calls } = mockApi(answers)
  renderApp(`/password/reset#token=${TOKEN}`)
  await choose('a long walk home', 'a long walk hime')
  expect(screen.getByLabelText('New password, again')).toHaveAccessibleDescription(/not the same/)
  expect(screen.getByLabelText('New password, again')).toHaveFocus()
  expect(calls.map(({ key }) => key)).not.toContain('POST /api/password/reset')
})

test('a password that is refused says why on its field', async () => {
  mockApi({ ...answers, 'POST /api/password/reset': () => json({ code: 'WEAK_PASSWORD', reason: 'is-email' }, 422) })
  renderApp(`/password/reset#token=${TOKEN}`)
  await choose('ada.admin@acme.test')
  await waitFor(() =>
    expect(screen.getByLabelText('New password')).toHaveAccessibleDescription(/This password is your email address/),
  )
  expect(screen.getByLabelText('New password')).toHaveValue('ada.admin@acme.test')
})

test.each([`#token=${TOKEN}`, ''])('a link that does not work (%s) offers to ask for a new one', async (fragment) => {
  mockApi({ ...answers, 'POST /api/password/reset': () => json({ code: 'INVALID_TOKEN' }, 400) })
  renderApp(`/password/reset${fragment}`)
  if (fragment) await choose('a long walk home')
  expect(await screen.findByRole('heading', { level: 1, name: 'This link no longer works' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/password/forgot')
})

test('an address is confirmed with the token of the link and the password of the sign-up', async () => {
  const { calls } = mockApi({ ...answers, 'POST /api/email/verify': done })
  const { router } = renderApp(`/email/verify#token=${TOKEN}`)
  await userEvent.type(await screen.findByLabelText('Password'), 'a long walk home{Enter}')
  expect(await screen.findByRole('heading', { level: 1, name: 'Your address is confirmed' })).toBeInTheDocument()
  expect(calls.at(-1)?.body).toEqual({ token: TOKEN, password: 'a long walk home' })
  expect(router.state.location.hash).toBe('')
  expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/sign-in')
})

test('a password that the owner of the address did not choose leads to the reset', async () => {
  mockApi({ ...answers, 'POST /api/email/verify': () => json({ code: 'INVALID_CREDENTIALS' }, 401) })
  renderApp(`/email/verify#token=${TOKEN}`)
  await screen.findByLabelText('Password')
  expect(screen.queryByRole('link', { name: 'I did not choose this password' })).not.toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('Password'), 'not the password{Enter}')
  const way = await screen.findByRole('link', { name: 'I did not choose this password' })
  expect(way).toHaveAttribute('href', '/password/forgot')
  expect(screen.getAllByRole('alert')[0]).toHaveTextContent('This is not the password chosen at sign-up.')
})

test.each([
  ['INVALID_TOKEN', 400],
  ['NOT_FOUND', 404],
])('a confirmation link that is answered with %s offers sign-in and the reset', async (code, status) => {
  mockApi({ ...answers, 'POST /api/email/verify': () => json({ code }, status) })
  renderApp(`/email/verify#token=${TOKEN}`)
  await userEvent.type(await screen.findByLabelText('Password'), 'a long walk home{Enter}')
  expect(await screen.findByRole('heading', { level: 1, name: 'This link no longer works' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Reset your password' })).toHaveAttribute('href', '/password/forgot')
})

test.each([null, 'second-factor'] as const)(
  'the link of a reset works with a session that owes %s, and ends it',
  async (next) => {
    const session = sessionAnswers({ user: ADA, next })
    const { calls } = mockApi({
      ...session.answers,
      'POST /api/password/reset': () => {
        session.become(null)
        return done()
      },
    })
    const { location } = renderApp(`/password/reset#token=${TOKEN}`)
    await choose('a long walk home')
    expect(await screen.findByRole('heading', { level: 1, name: 'Your password is changed' })).toBeInTheDocument()
    expect(calls.find(({ key }) => key === 'POST /api/password/reset')?.body).toMatchObject({ token: TOKEN })
    await userEvent.click(screen.getByRole('link', { name: 'Go to sign in' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    expect(location()).toBe('/sign-in')
  },
)
