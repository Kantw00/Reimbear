import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import type { ReadingStatus } from '../../../expenses/reading/readingRoutes.ts'

const KEY = 'a key made up for this test'
const OFF: ReadingStatus = {
  ...{ on: false, provider: 'anthropic', state: 'off', keyOf: 'company', keyEnd: null },
  ...{ monthlyTokenLimit: 10_000_000, dailyPerPerson: 50, months: [] },
}
const WORKING: ReadingStatus = {
  ...OFF,
  ...{ on: true, state: 'working', keyEnd: 'wxyz' },
  months: [
    { month: '2026-02', read: 2, failed: 0, inputTokens: 8000, outputTokens: 500, estimatedDollars: '0.00105' },
    {
      month: '2026-03',
      read: 412,
      failed: 3,
      inputTokens: 1_640_000,
      outputTokens: 99_000,
      estimatedDollars: '0.2135',
    },
  ],
}

function serve(start: ReadingStatus, answers: Parameters<typeof mockApi>[0] = {}, roles: Role[] = ['admin']) {
  let status = start
  const api = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () =>
      json({
        user: { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada', email: 'ada@acme.test', locale: 'en' },
        ...{ method: 'password+totp', next: null, ssoCompanyId: null },
      }),
    'GET /api/companies': () =>
      json({
        companies: [{ id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01', name: 'Acme', roles, ssoRequired: false }],
      }),
    'GET /api/companies/current': () => json({}),
    'GET /api/reading': () => json(status),
    'PUT /api/reading/key': () => {
      status = { ...WORKING, months: [] }
      return json({ state: 'working' })
    },
    'POST /api/reading/test': () => {
      status = { ...status, on: true, state: 'working' }
      return json({ state: 'working' })
    },
    'PATCH /api/reading': (body) => {
      status = { ...status, ...(body as Partial<ReadingStatus>) }
      return json({ state: status.state })
    },
    ...answers,
  })
  return {
    ...api,
    become: (next: Partial<ReadingStatus>) => {
      status = { ...status, ...next }
    },
  }
}

async function open() {
  const app = renderApp('/settings/reading')
  await screen.findByRole('heading', { level: 2, name: /What leaves|Nothing leaves/ })
  return { ...app, user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name })
const keyField = () => screen.getByLabelText<HTMLInputElement>('AI key from Anthropic')

test('without a key the page is a set-up to finish, and says what leaves before the key is added', async () => {
  serve(OFF)
  const { container } = await open()
  expect(screen.getByRole('heading', { level: 1, name: 'Receipt reading' })).toBeInTheDocument()
  expect(document.title).toBe('Receipt reading – Reimbear')
  expect(screen.getByText('Set-up not finished')).toBeInTheDocument()
  expect(screen.getByText(/^The whole image of the receipt is sent to Anthropic/)).toBeInTheDocument()
  expect(screen.getByText(/1,000 receipts.*December 26, 2026/)).toBeInTheDocument()
  expect(screen.queryByText(/by hand|without a key/i)).not.toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})

test('the key is sent once, and is nowhere in the page after that', async () => {
  const { calls } = serve(OFF)
  const { user } = await open()
  expect(keyField()).toHaveAttribute('type', 'password')
  expect(keyField()).toHaveAttribute('autocomplete', 'new-password')
  await user.type(keyField(), `  ${KEY} `)
  await user.click(button('Add the AI key'))
  expect(await screen.findByText('In use')).toBeInTheDocument()
  expect(await screen.findAllByText('The set-up is finished')).not.toHaveLength(0)
  expect(calls.find(({ key }) => key === 'PUT /api/reading/key')?.body).toEqual({ key: KEY })
  expect(document.documentElement.outerHTML).not.toContain(KEY)
  expect(screen.getByText(/ends in wxyz/)).toBeInTheDocument()
  // Asked for again, the field is empty.
  await user.click(button('Replace key'))
  expect(keyField()).toHaveValue('')
  expect(document.documentElement.outerHTML).not.toContain(KEY)
})

test('a key that the provider refuses is said beside the field, and nothing looks saved', async () => {
  serve(OFF, { 'PUT /api/reading/key': () => json({ code: 'KEY_REFUSED' }, 422) })
  const { user } = await open()
  await user.type(keyField(), KEY)
  await user.click(button('Add the AI key'))
  await waitFor(() => expect(keyField()).toHaveAccessibleDescription(/The provider refuses this key/))
  expect(screen.getByText('Set-up not finished')).toBeInTheDocument()
  expect(screen.queryByText('In use')).not.toBeInTheDocument()
})

test('a key that could not be tested is kept, said as such, and tested again', async () => {
  const server = serve(OFF, {
    'PUT /api/reading/key': () => {
      server.become({ state: 'untested', keyEnd: 'wxyz' })
      return json({ code: 'PROVIDER_DOWN' }, 422)
    },
  })
  const { user } = await open()
  await user.type(keyField(), KEY)
  await user.click(button('Add the AI key'))
  expect(await screen.findByText('Not tested yet')).toBeInTheDocument()
  expect(document.documentElement.outerHTML).not.toContain(KEY)
  await user.click(button('Test key'))
  expect(await screen.findByText('In use')).toBeInTheDocument()
})

test.each([
  ['refused', 'Anthropic refuses this key'],
  ['no-credit', 'The account at Anthropic has no credit left'],
] as const)('a key that is %s says so, and that nothing leaves', async (state, title) => {
  serve({ ...WORKING, on: false, state })
  const { container } = await open()
  expect(screen.getByText(title)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Nothing leaves your server today' })).toBeInTheDocument()
  expect(button('Test key')).toBeEnabled()
  expect(button('Replace key')).toBeEnabled()
  expect(await axeViolations(container)).toEqual([])
})

test('a test that fails says why, and shows the state that the server has now', async () => {
  const server = serve(WORKING, {
    'POST /api/reading/test': () => {
      server.become({ on: false, state: 'no-credit' })
      return json({ code: 'NO_CREDIT' }, 422)
    },
  })
  const { user } = await open()
  await user.click(button('Test key'))
  expect(await screen.findByText('The account at Anthropic has no credit left')).toBeInTheDocument()
})

test('the budget is set in receipts a day and tokens a month, and only what changed is sent', async () => {
  const { calls } = serve(WORKING)
  const { user } = await open()
  expect(button('Save the limits')).toBeDisabled()
  const month = screen.getByLabelText<HTMLInputElement>('Tokens a month for the company')
  expect(month).toHaveAccessibleDescription(/about 1,500 receipts.*\$2/)
  const day = screen.getByLabelText<HTMLInputElement>('Receipts a day for each person')
  await user.clear(day)
  await user.click(button('Save the limits'))
  expect(day).toHaveAccessibleDescription(/whole number/)
  await user.type(day, '20')
  await user.click(button('Save the limits'))
  await waitFor(() =>
    expect(calls.find(({ key }) => key === 'PATCH /api/reading')?.body).toEqual({ dailyPerPerson: 20 }),
  )
  await waitFor(() => expect(button('Save the limits')).toBeDisabled())
  expect(day).toHaveValue('20')
})

test('what was read each month is listed with what it cost, the last month first', async () => {
  serve(WORKING)
  await open()
  const rows = within(screen.getByRole('table')).getAllByRole('row')
  expect(rows[1]).toHaveTextContent(/March 2026.*412.*3.*1,739,000.*\$0.21/)
  // Less than a cent is not nothing.
  expect(rows[2]).toHaveTextContent(/February 2026.*< \$0.01/)
})

test('on an installation that holds the key, nobody meets it', async () => {
  serve({ ...WORKING, keyOf: 'installation', keyEnd: null })
  await open()
  expect(screen.queryByText(/key/i)).not.toBeInTheDocument()
  expect(screen.queryByText(/bills your company/)).not.toBeInTheDocument()
  // Whoever pays for it sets the limits, and knows what it costs.
  expect(screen.getByText('Tokens a month for the company').nextSibling).toHaveTextContent('10,000,000')
  expect(screen.getByText(/^Whoever runs this installation sets them/)).toBeInTheDocument()
  expect(within(screen.getByRole('main')).queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
})

test('an accountant sees the state, the limits and the use, and can change none of them', async () => {
  serve(WORKING, {}, ['accountant'])
  const { container } = await open()
  const main = within(screen.getByRole('main'))
  expect(main.getByText('In use')).toBeInTheDocument()
  expect(main.getByText(/ends in wxyz/)).toBeInTheDocument()
  expect(main.getByText('Receipts a day for each person').nextSibling).toHaveTextContent('50')
  expect(main.getByText('Tokens a month for the company').nextSibling).toHaveTextContent('10,000,000')
  expect(main.getAllByRole('row')[1]).toHaveTextContent(/March 2026.*412.*3.*1,739,000.*\$0.21/)
  expect(main.queryByRole('button')).not.toBeInTheDocument()
  expect(main.queryByRole('textbox')).not.toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})

test.each([
  ['off', 'Set-up not finished'],
  ['refused', 'Refused'],
] as const)('while the key is %s, an accountant learns who can act', async (state, badge) => {
  serve({ ...WORKING, on: false, state, keyEnd: null }, {}, ['accountant'])
  await open()
  const main = within(screen.getByRole('main'))
  expect(main.getByText(badge)).toBeInTheDocument()
  expect(main.getByText(/^Receipts are saved and not read. Administrators/)).toBeInTheDocument()
  expect(main.queryByRole('button')).not.toBeInTheDocument()
  expect(main.queryByLabelText('AI key from Anthropic')).not.toBeInTheDocument()
})

test('a page that cannot be loaded says so and tries again', async () => {
  let isDown = true
  serve(OFF, { 'GET /api/reading': () => (isDown ? json({ code: 'RATE_LIMITED' }, 429) : json(OFF)) })
  renderApp('/settings/reading')
  const retry = await screen.findByRole('button', { name: 'Try again' })
  isDown = false
  await userEvent.setup().click(retry)
  expect(await screen.findByText('Set-up not finished')).toBeInTheDocument()
})
