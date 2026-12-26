import { screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { mockApi } from '../../../test/api-mock.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { answersFor, bern, diner } from '../../pages/expenses/Approvals/testReports.ts'

test('the menu of a manager says how many wait', async () => {
  mockApi(answersFor(() => [bern, diner]))
  renderApp('/account')
  expect(await screen.findByRole('link', { name: 'Approvals 2 waiting' })).toBeInTheDocument()
})

test('nothing is asked for someone who approves nothing', async () => {
  const { calls } = mockApi(answersFor(() => [bern], ['employee', 'accountant']))
  renderApp('/account')
  expect(await screen.findByRole('heading', { level: 1, name: 'Account' })).toBeInTheDocument()
  await waitFor(() => expect(calls.some(({ key }) => key === 'GET /api/companies/current')).toBe(true))
  expect(calls.filter(({ key }) => key === 'GET /api/approvals')).toEqual([])
})
