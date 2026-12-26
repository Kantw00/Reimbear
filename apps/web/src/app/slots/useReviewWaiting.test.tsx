import type { Role } from '@reimbear/core'
import { act, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { tellReviewChanged, useReviewWaiting } from './useReviewWaiting.ts'

const company = vi.hoisted(() => ({ roles: [] as string[] }))
vi.mock('../../api/company.tsx', () => ({ useCompany: () => ({ current: { id: 'acme', roles: company.roles } }) }))

function Count() {
  return <output>{useReviewWaiting() ?? 'not known'}</output>
}

function open(...roles: Role[]) {
  company.roles = roles
  let count = 9
  const { calls } = mockApi({
    'GET /api/review': () =>
      json({ expenses: [], totals: { expenses: count--, amount: 0, currency: 'CHF' }, next: null }),
  })
  render(<Count />)
  return calls
}

test('an accountant is told how many wait, and again after a review', async () => {
  const calls = open('accountant')
  expect(await screen.findByText('9')).toBeInTheDocument()
  act(tellReviewChanged)
  expect(await screen.findByText('8')).toBeInTheDocument()
  expect(calls).toHaveLength(2)
})

test('nothing is asked for someone who reviews nothing', async () => {
  const calls = open('employee', 'manager', 'admin')
  await act(async () => {})
  expect(screen.getByText('not known')).toBeInTheDocument()
  act(tellReviewChanged)
  expect(calls).toEqual([])
})
