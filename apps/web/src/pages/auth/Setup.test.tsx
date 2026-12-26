import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ADA, sessionAnswers } from '../../../test/session-answers.ts'
import { i18n } from '../../i18n/index.ts'

const SETUP = 'POST /api/setup'

afterEach(() => vi.restoreAllMocks())

const browserSpeaks = (language: string) => vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
const countryField = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'Country' })
const names = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent)

async function fillIn({ country = 'Switzerland', password = 'a long walk home' } = {}) {
  await userEvent.type(await screen.findByLabelText('Setup token'), 'the-token')
  await userEvent.type(screen.getByLabelText('Company name'), 'Acme')
  if (country) await userEvent.selectOptions(await countryField(), country)
  await userEvent.type(screen.getByLabelText('Your name'), 'Ada Admin')
  await userEvent.type(screen.getByLabelText('Email'), 'ada@acme.test')
  await userEvent.type(screen.getByLabelText('Password'), password)
}
const send = () => userEvent.click(screen.getByRole('button', { name: 'Create the company' }))

test('the first company is made, then the second factor is set up', async () => {
  const { become, answers } = sessionAnswers(null, { setupNeeded: true })
  const { calls } = mockApi({
    ...answers,
    [SETUP]: () => {
      become({ user: ADA, next: 'second-factor-setup' })
      return json({ companyId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01', next: 'second-factor-setup' }, 201)
    },
    'POST /api/second-factor/setup': () => json({ uri: 'otpauth://totp/a?secret=b', secret: 'JBSWY3DPEHPK3PXP' }),
  })
  const { location } = renderApp('/setup')
  expect(await screen.findByLabelText('Setup token')).toHaveAccessibleDescription(/cat secrets\/setup_token/)
  await fillIn()
  await send()
  await waitFor(() => expect(location()).toBe('/sign-in/second-factor/setup'))
  expect(calls.find(({ key }) => key === SETUP)?.body).toEqual({
    token: 'the-token',
    companyName: 'Acme',
    country: 'CH',
    locale: 'en',
    name: 'Ada Admin',
    email: 'ada@acme.test',
    password: 'a long walk home',
  })
})

test('the country starts on the region of the browser, under its name in the language shown', async () => {
  browserSpeaks('fr-CH')
  mockApi(sessionAnswers(null, { setupNeeded: true }).answers)
  renderApp('/setup')
  const select = await countryField()
  expect(select).toHaveValue('CH')
  expect(names(select)).toHaveLength(28)
  expect(names(select).slice(0, 3)).toEqual(['Austria', 'Belgium', 'Bulgaria'])
})

test.each(['en-US', 'fr'])('a browser in %s starts on no country, which must then be chosen', async (language) => {
  browserSpeaks(language)
  const { calls } = mockApi(sessionAnswers(null, { setupNeeded: true }).answers)
  renderApp('/setup')
  expect(await countryField()).toHaveValue('')
  await fillIn({ country: '' })
  await send()
  expect(await countryField()).toHaveAccessibleDescription(/Choose the country of your company\./)
  expect(await countryField()).toHaveFocus()
  expect(calls.map(({ key }) => key)).not.toContain(SETUP)
})

test('the language of the company is the one being read, and choosing one changes the page at once', async () => {
  mockApi(sessionAnswers(null, { setupNeeded: true }).answers)
  renderApp('/setup')
  await userEvent.type(await screen.findByLabelText('Company name'), 'Acme')
  await userEvent.selectOptions(await countryField(), 'Austria')
  await userEvent.click(screen.getByRole('button', { name: 'Language English' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Deutsch' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Reimbear einrichten' })).toBeInTheDocument()
  expect(i18n.language).toBe('de')
  expect(screen.getByLabelText('Name des Unternehmens')).toHaveValue('Acme')
  const select = screen.getByRole('combobox', { name: 'Land' })
  expect(select).toHaveValue('AT')
  // Sorted for the language: Ö stands with O.
  const german = names(select)
  expect(german.indexOf('Österreich')).toBe(german.indexOf('Niederlande') + 1)
})

test('a wrong setup token says where to find the right one, and keeps the answers', async () => {
  mockApi({
    ...sessionAnswers(null, { setupNeeded: true }).answers,
    [SETUP]: () => json({ code: 'SETUP_TOKEN_INVALID' }, 403),
  })
  renderApp('/setup')
  await fillIn()
  await send()
  expect(await screen.findByText(/^This is not the setup token of this server\./)).toBeInTheDocument()
  expect(screen.getByLabelText('Company name')).toHaveValue('Acme')
  expect(screen.getByLabelText('Password')).toHaveValue('a long walk home')
})

test('a password that is too short is said on its field', async () => {
  const { calls } = mockApi(sessionAnswers(null, { setupNeeded: true }).answers)
  renderApp('/setup')
  await fillIn({ password: 'honey' })
  await send()
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
    'At least 12 characters. This password is too short. Use at least 12 characters.',
  )
  expect(calls.map(({ key }) => key)).not.toContain(SETUP)
})

test('when someone else was faster, the way on is to sign in', async () => {
  const { become, answers } = sessionAnswers(null, { setupNeeded: true })
  mockApi({
    ...answers,
    [SETUP]: () => {
      become(null)
      return json({ code: 'ALREADY_SET_UP' }, 409)
    },
  })
  const { location } = renderApp('/setup')
  await fillIn()
  await send()
  expect(await screen.findByRole('heading', { level: 1, name: 'Reimbear is already set up' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Go to sign in' }))
  await waitFor(() => expect(location()).toBe('/sign-in'))
})
