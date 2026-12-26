import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { acme, goToBravo, inTwoCompanies, signedInAsAda } from '../../../test/acme-answers.ts'
import { held, json, mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'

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
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})
