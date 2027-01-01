import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { deviceIs } from '../../../test/device.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ADA, sessionAnswers } from '../../../test/session-answers.ts'
import { i18n } from '../../i18n/index.ts'

const SETUP = 'POST /api/setup'

// In London, whatever computer runs the tests.
beforeEach(() => deviceIs('en-GB', 'Europe/London'))
afterEach(() => vi.restoreAllMocks())

const countryField = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'Country' })
const field = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name })
const choice = (name: string) => screen.getByRole('radio', { name })
const question = () => screen.queryByRole('group', { name: /^Does your company get back the tax/ })

/** Opens the page on a device. `sent` is what the server was asked to make. */
async function openOn(language: string, timeZone: string | undefined, answer = () => json({ code: 'UNKNOWN' }, 502)) {
  deviceIs(language, timeZone)
  const { calls } = mockApi({ ...sessionAnswers(null, { setupNeeded: true }).answers, [SETUP]: answer })
  const app = renderApp('/setup')
  await countryField()
  return { ...app, sent: () => calls.filter(({ key }) => key === SETUP).map(({ body }) => body) }
}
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
  deviceIs('en-US', 'Europe/Zurich')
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
    currency: 'CHF',
    timeZone: 'Europe/Zurich',
    locale: 'en',
    name: 'Ada Admin',
    email: 'ada@acme.test',
    password: 'a long walk home',
  })
})

test('the country starts on the region of the browser, under its name in the language shown', async () => {
  await openOn('fr-CH', 'Europe/Zurich')
  const select = await countryField()
  expect(select).toHaveValue('CH')
  // Every country of ISO 3166-1, and Kosovo.
  expect(names(select)).toHaveLength(250)
  expect(names(select).slice(0, 3)).toEqual(['Afghanistan', 'Åland Islands', 'Albania'])
  expect(names(select)).toContain('Kosovo')
})

test.each([
  { language: 'en-US', timeZone: 'America/Los_Angeles', country: 'US', currency: 'USD', isAsked: true },
  { language: 'en-US', timeZone: 'Africa/Nairobi', country: 'KE', currency: 'KES', isAsked: true },
  { language: 'ja', timeZone: 'Asia/Tokyo', country: 'JP', currency: 'JPY', isAsked: true },
  { language: 'de-CH', timeZone: 'Europe/Zurich', country: 'CH', currency: 'CHF', isAsked: false },
])('a device in $timeZone proposes its place, which is sent as it is shown', async (one) => {
  const { language, timeZone, country, currency, isAsked } = one
  const { sent, container } = await openOn(language, timeZone)
  expect(await countryField()).toHaveValue(country)
  expect(field('Currency')).toHaveValue(currency)
  expect(field('Time zone')).toHaveValue(timeZone)
  // The hour that it is there shows a wrong zone.
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long' }).format(new Date())
  expect(field('Time zone')).toHaveAccessibleDescription(new RegExp(`^It is now .+ there, ${time}`))
  expect(question() !== null).toBe(isAsked)
  expect(screen.queryByText(/^Reimbear has no tax rates, mileage rates or period/) !== null).toBe(isAsked)
  expect(await axeViolations(container)).toEqual([])
  await fillIn({ country: '' })
  await send()
  await waitFor(() => expect(sent()).toHaveLength(1))
  const place = { country, currency, timeZone, ...(isAsked && { taxMode: 'printed' }) }
  expect(sent()).toEqual([
    {
      ...{ token: 'the-token', companyName: 'Acme', name: 'Ada Admin', email: 'ada@acme.test' },
      ...{ password: 'a long walk home', locale: 'en' },
      ...place,
    },
  ])
})

test('the answer on taxes goes with a country that is asked for it, and with no other', async () => {
  const { sent } = await openOn('en-US', 'Africa/Nairobi')
  expect(choice('No, or I do not know yet')).toBeChecked()
  expect(choice('Yes')).toHaveAccessibleDescription(/until then, nothing is claimed/)
  await userEvent.click(choice('Yes'))
  await fillIn({ country: '' })
  await send()
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]).toMatchObject({ country: 'KE', taxMode: 'rates' })
  await userEvent.selectOptions(await countryField(), 'France')
  expect(question()).not.toBeInTheDocument()
  await send()
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[1]).toMatchObject({ country: 'FR', currency: 'EUR' })
  expect(sent()[1]).not.toHaveProperty('taxMode')
})

test.each([
  ['en-US', 'UTC'],
  ['fr', undefined],
])('a browser in %s and in the zone %s starts on no country, which must then be chosen', async (...device) => {
  const [language, timeZone] = device
  const { sent } = await openOn(language ?? '', timeZone)
  expect(await countryField()).toHaveValue('')
  expect(field('Currency')).toHaveValue('')
  expect(field('Time zone')).toHaveValue(timeZone ?? '')
  await fillIn({ country: '' })
  await send()
  expect(await countryField()).toHaveAccessibleDescription(/Choose the country of your company\./)
  expect(await countryField()).toHaveFocus()
  expect(field('Currency')).toBeInvalid()
  expect(field('Time zone').getAttribute('aria-invalid') === 'true').toBe(timeZone === undefined)
  expect(sent()).toEqual([])
})

test('the currency follows the country, until the person chooses another one', async () => {
  await openOn('en-US', 'America/Los_Angeles')
  await userEvent.selectOptions(await countryField(), 'Japan')
  expect(field('Currency')).toHaveValue('JPY')
  // Nobody lives there, and no currency is proposed. The next country has one again.
  await userEvent.selectOptions(await countryField(), 'Antarctica')
  expect(field('Currency')).toHaveValue('')
  await userEvent.selectOptions(await countryField(), 'Kenya')
  expect(field('Currency')).toHaveValue('KES')
  await userEvent.selectOptions(field('Currency'), 'USD, US Dollar')
  await userEvent.selectOptions(await countryField(), 'El Salvador')
  await userEvent.selectOptions(await countryField(), 'Canada')
  expect(field('Currency')).toHaveValue('USD')
  // The zone is that of the device, wherever the company is.
  expect(field('Time zone')).toHaveValue('America/Los_Angeles')
})

test('every currency in force can be chosen, also one that no country proposes', async () => {
  await openOn('en-GB', 'Europe/London')
  const codes = [...field('Currency').options].map(({ value }) => value)
  expect(codes).toEqual(expect.arrayContaining(['GBP', 'SVC', 'VED', 'CHE', 'UYW']))
  expect(codes).not.toContain('ITL')
})

test.each([
  ['SETUP_TOKEN_INVALID', 403, () => screen.getByLabelText('Setup token')],
  ['UNKNOWN_CURRENCY', 422, () => field('Currency')],
  ['CURRENCY_REQUIRED', 422, () => field('Currency')],
  ['UNKNOWN_TIME_ZONE', 422, () => field('Time zone')],
  ['TIME_ZONE_REQUIRED', 422, () => field('Time zone')],
  ['ACCOUNT_EXISTS', 409, () => screen.getByLabelText('Email')],
  ['WEAK_PASSWORD', 422, () => screen.getByLabelText('Password')],
] as const)('%s is said at the field that it is about', async (code, status, refused) => {
  await openOn('en-GB', 'Europe/London', () => json({ code }, status))
  await fillIn({ country: '' })
  expect(refused()).not.toBeInvalid()
  await send()
  await waitFor(() => expect(refused()).toBeInvalid())
  // There, and nowhere else.
  expect([...document.querySelectorAll('[aria-invalid="true"]')]).toEqual([refused()])
  expect(refused()).toHaveFocus()
})

test.each([
  ['Email', 'ada@acme'],
  ['Company name', 'https://acme.test'],
  ['Your name', 'x'.repeat(201)],
])('an entry that the server cannot accept is said at its field: %s', async (label, typed) => {
  await openOn('en-GB', 'Europe/London', () => json({ code: 'INVALID_REQUEST' }, 400))
  await fillIn({ country: '' })
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.click(input)
  await userEvent.paste(typed)
  await send()
  await waitFor(() => expect(input).toBeInvalid())
  expect(input).toHaveAccessibleDescription(/cannot be used|not a complete email address/)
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
  expect(german.indexOf('Österreich')).toBe(german.indexOf('Oman') + 1)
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
