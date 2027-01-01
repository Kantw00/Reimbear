import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { ACCOUNT_PAGE, json, mockApi } from '../../test/api-mock.ts'
import { axeViolations } from '../../test/axe.ts'
import { homeAnswers } from '../../test/home-answers.ts'
import { renderApp } from '../../test/render-app.tsx'
import { acme } from '../pages/expenses/configure/fakeCompany.ts'
import { NO_LOOK } from '../pages/expenses/Look/lookForm.ts'
import { reportOf } from '../pages/expenses/Report/testReport.ts'
import { EXPENSE_PATHS } from './expense-paths.ts'

const waiting = vi.hoisted(() => ({ approvals: null as number | null, review: null as number | null }))
vi.mock('./slots/useApprovalsWaiting.ts', () => ({ useApprovalsWaiting: () => waiting.approvals }))
vi.mock('./slots/useReviewWaiting.ts', () => ({ useReviewWaiting: () => waiting.review, useReviewChanged: () => {} }))
beforeEach(() => void Object.assign(waiting, { approvals: null, review: null }))

const ACME = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const BRAVO = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0b02'
const REPORT = '/reports/6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e05'
const ada = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada', email: 'ada@acme.test', locale: 'en' }
const companyOf = (id: string, name: string, roles: Role[]) => ({ id, name, roles, ssoRequired: false })

/** What the pages of the settings ask for when they open. */
function settingsAnswers(): Parameters<typeof mockApi>[0] {
  const { categories, rules, projects, settings, vatRates, mileage, policy, places } = acme()
  return {
    'GET /api/categories': () => json({ categories }),
    'GET /api/rules': () => json({ rules }),
    'GET /api/projects': () => json({ projects }),
    'GET /api/accounting-settings': () => json(settings),
    'GET /api/vat-rates': () => json(vatRates),
    'GET /api/mileage/rates': () => json(mileage),
    'GET /api/policy': () => json(policy),
    'GET /api/policy/places': () => json({ currency: 'CHF', places }),
    'GET /api/policy/official-nights': () => json({ code: 'RATE_UNKNOWN' }, 404),
  }
}

const TEAM = { id: 'sales', name: 'Sales', manager: null, managerValid: false, members: 0, newcomers: true }

function signIn(...companies: ReturnType<typeof companyOf>[]) {
  return mockApi({
    ...ACCOUNT_PAGE,
    ...homeAnswers(),
    ...settingsAnswers(),
    'GET /api/people': () => json({ people: [] }),
    'GET /api/teams': () => json({ teams: [TEAM] }),
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user: ada, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () => json({ companies }),
    'GET /api/companies/current': () => json({ country: 'CH', currency: 'CHF', timeZone: 'Europe/Zurich' }),
    'GET /api/approvals': () => json({ reports: [], next: null }),
    'GET /api/look/draft': () => json({ draft: NO_LOOK, adjusted: [] }),
    'GET /api/exports/ready': () => json({ currency: 'CHF', months: [] }),
    'GET /api/exports': () => json({ currency: 'CHF', exports: [], next: null }),
    'GET /api/payments/ready': () =>
      json({
        currency: 'CHF',
        companyAccount: { state: 'none', ibanEnd: null },
        hasBankFile: true,
        problems: [],
        people: [],
      }),
    'GET /api/payments': () => json({ batches: [], next: null }),
    'GET /api/bank-accounts/pending': () => json({ accounts: [], held: [] }),
    [`GET /api${REPORT}`]: () => json(reportOf({ title: 'Report' })),
    // What the page Review asks.
    'GET /api/review': () => json({ expenses: [], totals: { expenses: 0, amount: 0, currency: 'CHF' }, next: null }),
  })
}
const signInAs = (...roles: Role[]) => signIn(companyOf(ACME, 'Acme', roles))

async function menu() {
  await screen.findByRole('link', { name: 'My expenses' })
  return within(screen.getByRole('navigation'))
    .getAllByRole('link')
    .map((link) => link.textContent)
}

const OWN = ['My expenses', 'New expense', 'Mileage', 'Expense policy', 'Account']

test.each<[Role, string[]]>([
  ['employee', OWN],
  ['manager', ['Approvals', 'Mileage rates', ...OWN]],
  [
    'accountant',
    [
      ...[
        'Review',
        'Exports',
        'Payments',
        'Categories',
        'Policy and rules',
        'Accounting',
        'Mileage rates',
        'Receipt reading',
      ],
      'Activity',
      ...OWN,
    ],
  ],
  [
    'admin',
    [
      ...[
        'Members',
        'Teams',
        'Categories',
        'Policy and rules',
        'Accounting',
        'Mileage rates',
        'Receipt reading',
        'Look',
      ],
      ...['Company', 'Single sign-on', 'Activity'],
      ...OWN,
    ],
  ],
])('the navigation of the role %s', async (role, expected) => {
  signInAs(role)
  renderApp('/account')
  expect(await menu()).toEqual(expected)
})

test('roles add up in the navigation, and nothing is there twice', async () => {
  signInAs('manager', 'admin')
  renderApp('/account')
  const labels = await menu()
  expect(labels).toEqual(expect.arrayContaining(['Approvals', 'Members', 'Mileage rates']))
  expect(new Set(labels).size).toBe(labels.length)
})

test('Approvals and Review say how many wait', async () => {
  Object.assign(waiting, { approvals: 3, review: 12 })
  signInAs('manager', 'accountant')
  renderApp('/approvals')
  expect(await screen.findByRole('link', { name: /^Approvals/ })).toHaveAccessibleName('Approvals 3 waiting')
  expect(screen.getByRole('link', { name: /^Review/ })).toHaveAccessibleName('Review 12 waiting')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('nothing that waits, and nothing known, is no number', async () => {
  Object.assign(waiting, { approvals: 0 })
  signInAs('manager', 'accountant')
  renderApp('/account')
  expect(await screen.findByRole('link', { name: 'Approvals' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Review' })).toBeInTheDocument()
})

test.each([
  ['/', 'My expenses'],
  [REPORT, 'Report'],
  ['/approvals', 'Approvals'],
  ['/review', 'Review'],
  ['/exports', 'Exports'],
  ['/payments', 'Payments'],
  ['/settings/categories', 'Categories'],
  ['/settings/rules', 'Policy and rules'],
  ['/settings/rules/hotels', 'Hotels by place'],
  ['/settings/rules/hotels/paste', 'Paste a list'],
  ['/settings/rules/hotels/official', 'Take over the official list'],
  ['/settings/rules/teams', 'Exceptions for a team'],
  ['/settings/accounting', 'Accounting'],
  ['/settings/mileage', 'Mileage rates'],
  ['/settings/people', 'Teams'],
  ['/settings/look', 'Look'],
  ['/notices', 'Notices'],
])('%s shows its page in the frame', async (address, title) => {
  signInAs('manager', 'accountant', 'admin')
  renderApp(address)
  const main = await screen.findByRole('main')
  await waitFor(() => expect(within(main).getByRole('heading', { level: 1, name: title })).toBeInTheDocument())
  expect(document.title).toBe(`${title} – Reimbear`)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test.each<[string, Role[]]>([
  [EXPENSE_PATHS.approvals, ['accountant', 'admin']],
  [EXPENSE_PATHS.review, ['manager', 'admin']],
  [EXPENSE_PATHS.exports, ['manager', 'admin']],
  [EXPENSE_PATHS.payments, ['manager', 'admin']],
  [EXPENSE_PATHS.categories, ['employee', 'manager']],
  [EXPENSE_PATHS.rules, ['employee', 'manager']],
  [EXPENSE_PATHS.policyPlaces, ['employee', 'manager']],
  [EXPENSE_PATHS.policyPaste, ['manager', 'accountant']],
  [EXPENSE_PATHS.policyOfficial, ['manager', 'accountant']],
  [EXPENSE_PATHS.policyTeams, ['employee', 'manager']],
  [EXPENSE_PATHS.accounting, ['employee', 'manager']],
  [EXPENSE_PATHS.mileageRates, ['employee']],
  [EXPENSE_PATHS.people, ['manager', 'accountant']],
  [EXPENSE_PATHS.reading, ['employee', 'manager']],
  [EXPENSE_PATHS.look, ['manager', 'accountant']],
])('%s says that it is not open to the roles that lack it', async (address, roles) => {
  signInAs(...roles)
  renderApp(address)
  const main = await screen.findByRole('main')
  expect(await within(main).findByRole('heading', { level: 1, name: 'This page is not open to you' })).toBeVisible()
  expect(main).toHaveTextContent('Your roles do not allow this. Ask an administrator of your company.')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a link that names a company opens it in this tab, and only then the page', async () => {
  const { calls } = signIn(companyOf(ACME, 'Acme', ['employee']), companyOf(BRAVO, 'Bravo', ['employee']))
  const { location, router } = renderApp(`${REPORT}?company=${BRAVO}&tab=comments#last`)
  expect(await screen.findByRole('heading', { level: 1, name: 'Report' })).toBeInTheDocument()
  expect(location()).toBe(`${REPORT}?tab=comments`)
  expect(router.state.location.hash).toBe('#last')
  expect(screen.getByRole('combobox', { name: 'Company' })).toHaveValue(BRAVO)
  expect(sessionStorage.getItem('reimbear.company')).toBe(BRAVO)
  // The other company was not asked for anything.
  expect(calls.filter(({ key }) => key === 'GET /api/companies/current').map(({ company }) => company)).toEqual([BRAVO])
})

test('a link followed inside the app changes the company too', async () => {
  const user = userEvent.setup()
  signIn(companyOf(ACME, 'Acme', ['employee']), companyOf(BRAVO, 'Bravo', ['employee']))
  const { router, location } = renderApp('/account')
  await screen.findByRole('heading', { level: 1, name: 'Account' })
  await router.navigate(`${REPORT}?company=${BRAVO}`)
  await waitFor(() => expect(location()).toBe(REPORT))
  expect(await screen.findByRole('heading', { level: 1, name: 'Report' })).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Company' })).toHaveValue(BRAVO)
  // From then on the choice is the person's again.
  await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Acme')
  expect(sessionStorage.getItem('reimbear.company')).toBe(ACME)
})

test('a company that is not one of the person is left out of the address, and changes nothing', async () => {
  signIn(companyOf(ACME, 'Acme', ['employee']))
  const { location } = renderApp(`${REPORT}?company=${BRAVO}`)
  expect(await screen.findByRole('heading', { level: 1, name: 'Report' })).toBeInTheDocument()
  expect(location()).toBe(REPORT)
  expect(sessionStorage.getItem('reimbear.company')).toBe(ACME)
})

test('signing in first does not lose the company of the link', async () => {
  mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ code: 'UNAUTHENTICATED' }, 401),
  })
  const { location } = renderApp(`${REPORT}?company=${BRAVO}`)
  await waitFor(() =>
    expect(location()).toBe(`/sign-in?${new URLSearchParams({ return_to: `${REPORT}?company=${BRAVO}` })}`),
  )
})
