import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { acme, goToBravo, inTwoCompanies, signedInAsAda } from '../../../test/acme-answers.ts'
import { held, json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { deviceIs } from '../../../test/device.ts'
import { renderApp } from '../../../test/render-app.tsx'

// In London, whatever computer runs the tests.
beforeEach(() => deviceIs('en-GB', 'Europe/London'))
afterEach(() => vi.restoreAllMocks())

const changes = (calls: { key: string; body: unknown }[]) =>
  calls.filter(({ key }) => key.startsWith('PATCH')).map(({ key, body }) => [key, body])

async function openForm() {
  renderApp('/settings/company')
  return screen.findByRole('textbox', { name: 'Company name' })
}

test('the name and the language go to their two routes', async () => {
  const { calls } = mockApi({
    ...signedInAsAda,
    'PATCH /api/companies/current': () => json({}),
    'PATCH /api/companies/current/settings': () => json({}),
  })
  const name = await openForm()
  expect(name).toHaveValue('Acme')
  await userEvent.clear(name)
  await userEvent.type(name, 'Acme Group')
  await userEvent.click(screen.getByRole('button', { name: 'Language Deutsch' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Français' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('The company is saved.'),
  )
  expect(changes(calls)).toEqual([
    ['PATCH /api/companies/current', { name: 'Acme Group' }],
    ['PATCH /api/companies/current/settings', { locale: 'fr' }],
  ])
})

test('a save stays in the company where it started, whatever is chosen meanwhile', async () => {
  const renaming = held(() => json({}))
  const { calls } = mockApi({
    ...signedInAsAda,
    ...inTwoCompanies,
    'PATCH /api/companies/current': renaming.answer,
    'PATCH /api/companies/current/settings': () => json({}),
  })
  await userEvent.type(await openForm(), ' Group')
  await userEvent.click(screen.getByRole('button', { name: 'Language Deutsch' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Français' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await goToBravo()
  renaming.release()
  const messages = screen.getByRole('region', { name: 'Notifications' })
  await waitFor(() => expect(messages).toHaveTextContent(/Acme\s*The company is saved\./))
  const sent = calls.filter(({ key }) => key.startsWith('PATCH'))
  expect(sent.map(({ body, company }) => [body, company])).toEqual([
    [{ name: 'Acme Group' }, acme.id],
    [{ locale: 'fr' }, acme.id],
  ])
})

test('only what changed is sent', async () => {
  const { calls } = mockApi({ ...signedInAsAda, 'PATCH /api/companies/current': () => json({}) })
  await userEvent.type(await openForm(), ' Group')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(changes(calls)).toEqual([['PATCH /api/companies/current', { name: 'Acme Group' }]]))
})

test('an empty name is not sent', async () => {
  const { calls } = mockApi(signedInAsAda)
  const name = await openForm()
  await userEvent.clear(name)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(name).toHaveAccessibleDescription(/Enter the name of the company\./)
  expect(changes(calls)).toEqual([])
})

test('a refusal is explained, and what was typed stays', async () => {
  mockApi({ ...signedInAsAda, 'PATCH /api/companies/current': () => json({ code: 'INVALID_REQUEST' }, 400) })
  const name = await openForm()
  await userEvent.type(name, ' http://')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/^Some of what was entered cannot be accepted\./)).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Company name' })).toHaveValue('Acme http://')
})

test('the country and the currency are shown and cannot be changed', async () => {
  mockApi(signedInAsAda)
  await openForm()
  expect(screen.getByText('Switzerland')).toBeInTheDocument()
  expect(screen.getByText('Swiss Franc (CHF)', { exact: false })).toBeInTheDocument()
  // What can be chosen here is the time zone and the unit, and neither of these two.
  const chosen = screen.getAllByRole('combobox').map((select) => select.getAttribute('id'))
  expect(chosen).toEqual([timeZone(), unit()].map(({ id }) => id))
})

const timeZone = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Time zone of the company' })
const unit = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Distances' })
const warning = () => screen.queryByText(/^Reports that are reviewed and not exported yet can move/)
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save' }))

/** Acme, whose settings change as on the server. `asked` counts how often the company was read. */
function inLosAngeles() {
  const company = { ...acme, country: 'US', currency: 'USD', locale: 'en', memberId: acme.id }
  const settings = { timeZone: 'America/Los_Angeles', distanceUnit: 'mile' }
  const { calls } = mockApi({
    ...signedInAsAda,
    'GET /api/companies/current': () => json({ ...company, ...settings }),
    'PATCH /api/companies/current/settings': (body) => json(Object.assign(settings, body)),
  })
  return { calls, asked: () => calls.filter(({ key }) => key === 'GET /api/companies/current').length }
}

test('before the time zone changes, the page says what moves with it, and the frame then counts in the new one', async () => {
  const { calls, asked } = inLosAngeles()
  await openForm()
  expect(timeZone()).toHaveValue('America/Los_Angeles')
  expect(timeZone()).toHaveAccessibleDescription(/^It is now .+ there, /)
  expect(warning()).not.toBeInTheDocument()
  await userEvent.selectOptions(timeZone(), 'America/New_York')
  expect(warning()).toHaveTextContent(/to another month or year of the accounts/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  // Nothing moves before it is saved, nor when the zone goes back.
  await userEvent.selectOptions(timeZone(), 'America/Los_Angeles')
  expect(warning()).not.toBeInTheDocument()
  await userEvent.selectOptions(timeZone(), 'America/New_York')
  expect(changes(calls)).toEqual([])
  const before = asked()
  await save()
  await waitFor(() => expect(warning()).not.toBeInTheDocument())
  expect(changes(calls)).toEqual([['PATCH /api/companies/current/settings', { timeZone: 'America/New_York' }]])
  // The page reads the company again, and so does the frame, which tells every page what day it is.
  expect(asked() - before).toBe(2)
  expect(timeZone()).toHaveValue('America/New_York')
})

test('the unit of distance is changed alone, and the days stay as they are', async () => {
  const { calls, asked } = inLosAngeles()
  await openForm()
  expect(unit()).toHaveValue('mile')
  const before = asked()
  await userEvent.selectOptions(unit(), 'Kilometres')
  expect(warning()).not.toBeInTheDocument()
  await save()
  await waitFor(() => expect(asked() - before).toBe(1))
  expect(changes(calls)).toEqual([['PATCH /api/companies/current/settings', { distanceUnit: 'km' }]])
  await waitFor(() => expect(unit()).toHaveValue('km'))
})

test('a server from before companies had a time zone gives that of the country', async () => {
  mockApi(signedInAsAda)
  await openForm()
  expect(timeZone()).toHaveValue('Europe/Zurich')
  expect(unit()).toHaveValue('km')
})

test('a time zone that the server does not know is refused at its field, and stays chosen', async () => {
  mockApi({
    ...signedInAsAda,
    'PATCH /api/companies/current/settings': () => json({ code: 'UNKNOWN_TIME_ZONE' }, 422),
  })
  await openForm()
  await userEvent.selectOptions(timeZone(), 'Asia/Tokyo')
  await save()
  await waitFor(() => expect(timeZone()).toBeInvalid())
  expect(timeZone()).toHaveValue('Asia/Tokyo')
})
