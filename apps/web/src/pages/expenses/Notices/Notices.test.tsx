import { can, type Role } from '@reimbear/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { matchPath } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { changesIn, signedIn } from '../../../../test/company-api.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { EXPENSE_NEEDS, EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { PATHS } from '../../../app/paths.ts'
import { KINDS, type Notice } from './kinds.tsx'
import { pageOf } from './pageOf.ts'

afterEach(() => vi.useRealTimers())

const REPORT = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e05'

/** A notice of so many days ago, at noon. */
function notice(id: string, kind: Notice['kind'], daysAgo: number, more: Partial<Notice> = {}): Notice {
  const at = new Date()
  at.setDate(at.getDate() - daysAgo)
  at.setHours(12, 0, 0, 0)
  return { id, kind, reportId: null, title: null, data: {}, createdAt: at.toISOString(), readAt: null, ...more }
}

/** What the server knows of the notices of the person, which it gives by pages of `size`. */
function mockNotices(notices: Notice[], { roles = ['employee'] as Role[], size = 50 } = {}) {
  return mockApi({
    ...signedIn(roles),
    'GET /api/notices': (_, { url }) => {
      const query = new URL(url).searchParams
      const start = Number(query.get('before') ?? 0)
      const end = start + Math.min(size, Number(query.get('limit') ?? size))
      const unread = notices.filter(({ readAt }) => readAt === null).length
      return json({ notices: notices.slice(start, end), unread, next: end < notices.length ? String(end) : null })
    },
    'POST /api/notices/read': (body) => {
      const { ids } = body as { ids?: string[] }
      for (const one of notices) if (!ids || ids.includes(one.id)) one.readAt = '2026-03-11T08:00:00.000Z'
      return new Response(null, { status: 204 })
    },
    'GET /api/bank-account': () => json({ code: 'UNKNOWN' }, 502),
    'GET /api/accounting-settings': () => json({ code: 'UNKNOWN' }, 502),
    'GET /api/notice-preferences': () => json({ preferences: [] }),
    [`GET /api/reports/${REPORT}`]: () => json({ code: 'NOT_FOUND' }, 404),
  })
}

const bell = (name: string | RegExp) => screen.findByRole('button', { name })

test('the bell counts what is unread, shows the latest five and leads to all', async () => {
  const user = userEvent.setup()
  const some = Array.from({ length: 7 }, (_, index) => notice(`n${index}`, 'report-approved', index))
  mockNotices(some)
  const { location } = renderApp('/account')
  const button = await bell('Notices, 7 unread')
  await user.click(button)
  const panel = within(screen.getByRole('region', { name: 'Latest notices' }))
  expect(panel.getAllByRole('listitem')).toHaveLength(5)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('region', { name: 'Latest notices' })).not.toBeInTheDocument()
  expect(button).toHaveFocus()

  await user.click(button)
  await user.click(screen.getByRole('link', { name: 'See all notices' }))
  expect(location()).toBe('/notices')
  expect(screen.queryByRole('region', { name: 'Latest notices' })).not.toBeInTheDocument()
})

test('a notice opens its report, is read from then on, and closes the bell', async () => {
  const user = userEvent.setup()
  const api = mockNotices([
    notice('one', 'report-returned', 0, { reportId: REPORT }),
    notice('two', 'comment-added', 0),
  ])
  const { location } = renderApp('/account')
  await user.click(await bell('Notices, 2 unread'))
  await user.click(screen.getByRole('link', { name: /^Unread: What you sent came back to you/ }))
  expect(location()).toBe(`/reports/${REPORT}`)
  expect(await bell('Notices, 1 unread')).toHaveAttribute('aria-expanded', 'false')
  expect(changesIn(api)).toEqual([['POST /api/notices/read', { ids: ['one'] }]])
})

test('a notice names what it is about, in the bell and on the page', async () => {
  const user = userEvent.setup()
  mockNotices([
    notice('one', 'report-approved', 0, { reportId: REPORT, title: 'Osaka trade fair', data: { single: 'false' } }),
    notice('two', 'report-returned', 0, {
      ...{ reportId: REPORT, title: 'Café du Port' },
      data: { single: 'true', action: 'refuse' },
    }),
    notice('three', 'nobody-can-approve', 0),
  ])
  renderApp('/notices')
  const approved = /^Unread: Your report is approved Osaka trade fair /
  const refused = /^Unread: Your expense was refused Café du Port Open it to read why\. /
  const main = within(await screen.findByRole('main'))
  expect(await main.findByRole('link', { name: approved })).toBeInTheDocument()
  expect(main.getByRole('link', { name: refused })).toBeInTheDocument()
  // A name that is cut is there whole for whoever points at it.
  expect(main.getByText('Osaka trade fair')).toHaveAttribute('title', 'Osaka trade fair')

  await user.click(await bell('Notices, 3 unread'))
  const panel = within(screen.getByRole('region', { name: 'Latest notices' }))
  expect(panel.getByRole('link', { name: approved })).toBeInTheDocument()
  expect(panel.getByRole('link', { name: refused })).toBeInTheDocument()
})

test('the bell asks every minute, and not while the tab is hidden', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  const notices = [notice('one', 'report-approved', 0)]
  mockNotices(notices)
  renderApp('/account')
  await bell('Notices, 1 unread')
  notices.unshift(notice('two', 'comment-added', 0))
  await act(() => vi.advanceTimersByTimeAsync(50_000))
  expect(await bell('Notices, 1 unread')).toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(11_000))
  expect(await bell('Notices, 2 unread')).toBeInTheDocument()

  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  notices.unshift(notice('three', 'comment-added', 0))
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(await bell('Notices, 2 unread')).toBeInTheDocument()
  visibility.mockReturnValue('visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(await bell('Notices, 3 unread')).toBeInTheDocument()
  visibility.mockRestore()
})

test('the page groups the notices by day, and shows the earlier ones when asked', async () => {
  const user = userEvent.setup()
  mockNotices(
    [notice('a', 'report-submitted', 0), notice('b', 'comment-added', 1), notice('c', 'expense-waiting', 9)],
    {
      size: 2,
    },
  )
  renderApp('/notices')
  expect(await screen.findByRole('heading', { name: 'Yesterday' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Earlier' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Show earlier notices' }))
  const earlier = within(await screen.findByRole('region', { name: 'Earlier' }))
  expect(earlier.getByText('An expense has not been sent for 30 days')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Show earlier notices' })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('everything can be marked as read, and the bell hears of it', async () => {
  const user = userEvent.setup()
  const api = mockNotices([notice('a', 'report-submitted', 0), notice('b', 'comment-added', 1)])
  renderApp('/notices')
  expect(await screen.findByText('2 unread')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Mark all as read' }))
  expect(await screen.findByText('You have read everything.')).toBeInTheDocument()
  expect(await bell('Notices, none unread')).toBeInTheDocument()
  expect(screen.queryByText('Unread:')).not.toBeInTheDocument()
  expect(changesIn(api)).toEqual([['POST /api/notices/read', { all: true }]])
})

test('the page and the bell count the same, whoever hears the news first', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const notices = [
    notice('one', 'batch-cancelled', 0, { data: { number: '3' } }),
    notice('two', 'batch-cancelled', 1, { data: { number: '2' } }),
    notice('three', 'batch-cancelled', 9, { data: { number: '1' } }),
  ]
  mockNotices(notices, { roles: ['admin'], size: 2 })
  renderApp('/notices')
  const main = within(await screen.findByRole('main'))
  expect(await main.findByText('3 unread')).toBeInTheDocument()
  await user.click(main.getByRole('button', { name: 'Show earlier notices' }))
  expect(await main.findByText(/^Payment 1 was cancelled/)).toBeInTheDocument()

  // The bell asks every minute, and the page then shows what is new above what was there.
  notices.unshift(notice('zero', 'batch-cancelled', 0, { data: { number: '4' } }))
  await act(() => vi.advanceTimersByTimeAsync(61_000))
  expect(await bell('Notices, 4 unread')).toBeInTheDocument()
  expect(main.getByText('4 unread')).toBeInTheDocument()
  expect(await main.findByText(/^Payment 4 was cancelled/)).toBeInTheDocument()
  expect(main.getAllByRole('listitem')).toHaveLength(4)

  // What is read in the bell is read on the page.
  await user.click(await bell('Notices, 4 unread'))
  const panel = within(screen.getByRole('region', { name: 'Latest notices' }))
  await user.click(panel.getAllByRole('button', { name: 'Mark as read' })[0] as HTMLElement)
  expect(await main.findByText('3 unread')).toBeInTheDocument()
  expect(await bell('Notices, 3 unread')).toBeInTheDocument()
  expect(main.getAllByRole('button', { name: 'Mark as read' })).toHaveLength(3)

  // So is what was read in another window.
  for (const one of notices) one.readAt = '2026-03-11T08:00:00.000Z'
  await act(() => vi.advanceTimersByTimeAsync(61_000))
  expect(await bell('Notices, none unread')).toBeInTheDocument()
  expect(main.getByText('You have read everything.')).toBeInTheDocument()
  expect(main.queryByRole('button', { name: 'Mark as read' })).not.toBeInTheDocument()
})

test('someone who was told nothing yet reads what will come here', async () => {
  mockNotices([])
  renderApp('/notices')
  expect(await screen.findByRole('heading', { name: 'Nothing has happened yet' })).toBeInTheDocument()
})

test('every kind has its words, and without the data to tell, none calls what was sent a report', async () => {
  const kinds = Object.keys(KINDS) as Notice['kind'][]
  mockNotices([
    ...kinds.map((kind) => notice(kind, kind, 0, { data: { percent: '80', number: '12' } })),
    notice('paid', 'report-reimbursed', 0, { data: { amount: '4990', currency: 'CHF', single: 'true' } }),
    notice('zero', 'report-reimbursed', 0, { data: { amount: '0', currency: 'CHF', numbers: '#3, #4' } }),
    notice('on', 'comment-added', 0, { data: { expenseId: 'expense' } }),
  ])
  renderApp('/notices')
  await screen.findByRole('heading', { name: 'Today' })
  const main = screen.getByRole('main')
  const list = within(main).getAllByRole('listitem')
  expect(list).toHaveLength(kinds.length + 3)
  expect(list.map((item) => item.textContent).filter((text) => /report|notices\.|\{\{/i.test(text ?? ''))).toEqual([])
  expect(main).toHaveTextContent('80% of the budget for receipt reading is used')
  expect(main).toHaveTextContent('Payment 12 was cancelled after its file was downloaded')
  expect(main).toHaveTextContent(/You were reimbursed CHF\s49\.90/)
  expect(main).toHaveTextContent('Your expenses are settled')
  expect(main).toHaveTextContent('Someone commented on an expense')
})

test.each<[Notice['kind'], string, string, string]>([
  ['report-submitted', 'submit', 'Someone sent you an expense to approve', 'Someone sent you a report to approve'],
  ['report-approved', 'approve', 'Your expense is approved', 'Your report is approved'],
  ['report-returned', 'refuse', 'Your expense was refused', 'Your report was refused'],
  ['report-returned', 'ask-correction', 'Your expense needs a correction', 'Your report needs a correction'],
  // Whoever approved reads it too.
  ['report-returned', 'return', 'Accounting sent back an expense', 'Accounting sent back a report'],
  ['report-to-review', 'approve', 'An approved expense can be reviewed', 'An approved report can be reviewed'],
  [
    'report-corrected',
    'review',
    'Accounting changed something in your expense',
    'Accounting changed something in your report',
  ],
  ['report-reversed', 'reverse', 'Accounting took back an expense of yours', 'Accounting took back a report of yours'],
])(
  '%s after %s: an expense sent on its own is an expense, and a report a report',
  async (kind, action, expense, report) => {
    mockNotices([
      notice('one', kind, 0, { reportId: REPORT, data: { action, single: 'true' } }),
      notice('two', kind, 0, { reportId: REPORT, data: { action, single: 'false' } }),
    ])
    renderApp('/notices')
    expect(await screen.findByText(expense)).toBeInTheDocument()
    expect(screen.getByText(report)).toBeInTheDocument()
  },
)

test('whoever approved what came back has nothing to correct, and an older account is no new one', async () => {
  mockNotices([
    notice('one', 'report-returned', 0, {
      reportId: REPORT,
      data: { action: 'return', single: 'false', approved: '1' },
    }),
    notice('two', 'bank-account-changed', 0, { data: { accountId: 'older', again: 'true' } }),
  ])
  renderApp('/notices')
  expect(await screen.findByText('Something you approved was sent back')).toBeInTheDocument()
  expect(screen.getByText('Your earlier bank account is used again')).toBeInTheDocument()
  expect(screen.queryByText(/Open it to read why|If you did not enter it/)).not.toBeInTheDocument()
})

test.each<[Notice['kind'], string | null, Role[], string]>([
  ['report-submitted', REPORT, ['manager'], `/reports/${REPORT}`],
  // A payment for several reports.
  ['report-reimbursed', null, ['employee'], '/'],
  ['bank-account-to-confirm', null, ['accountant'], '/payments'],
  ['bank-account-to-confirm', null, ['admin'], '/settings/people#accounts'],
  ['approval-rules-changed', null, ['admin'], '/settings/people'],
  ['approval-rules-changed', null, ['accountant'], '/settings/rules'],
  ['nobody-can-approve', null, ['admin'], '/settings/people'],
  ['bank-account-changed', null, ['admin'], '/account'],
  ['batch-cancelled', null, ['accountant'], '/payments'],
  ['batch-cancelled', null, ['admin', 'accountant'], '/payments'],
])('%s about %s, for %s, opens %s', (kind, reportId, roles, page) => {
  expect(pageOf({ kind, reportId, data: {} }, roles)).toBe(page)
})

const EVERYONE: Role[] = ['employee', 'manager', 'accountant', 'admin']
const OF_COMPANY = { company: 'true' }
const REPLACES = { replaces: 'true' }

/** Who the server tells of each kind, with the data that changes what it is about. */
const TOLD: Record<Notice['kind'], [roles: Role[], data?: Notice['data']][]> = {
  'report-submitted': [[['manager']]],
  'approval-waiting': [[['manager']]],
  'nobody-can-approve': [[['admin']]],
  'report-approved': [[EVERYONE]],
  'report-returned': [[EVERYONE]],
  'report-to-review': [[['accountant']]],
  'report-corrected': [[EVERYONE]],
  'report-reversed': [[EVERYONE]],
  'report-reimbursed': [[EVERYONE]],
  'comment-added': [[EVERYONE]],
  'expense-waiting': [[EVERYONE]],
  'bank-account-to-confirm': [[['accountant', 'admin']], [['accountant', 'admin'], OF_COMPANY]],
  'bank-account-entered': [
    [EVERYONE],
    [['accountant'], OF_COMPANY],
    [['admin'], REPLACES],
    [['admin'], { ...OF_COMPANY, ...REPLACES }],
  ],
  'bank-account-changed': [[EVERYONE]],
  'bank-account-refused': [[EVERYONE], [['accountant'], OF_COMPANY]],
  'batch-cancelled': [[['accountant', 'admin']]],
  'approval-rules-changed': [[['accountant', 'admin']]],
  'mileage-rate-changed': [[['accountant', 'admin']]],
  'reading-key-changed': [[['admin']]],
  'reading-budget': [[['admin']]],
  'reading-stopped': [[['admin']]],
  'maps-key-changed': [[['admin']]],
  'maps-stopped': [[['admin']]],
}

/** Whether someone with the role can open the page, as the routes of the app decide it. */
function isOpen(page: string, role: Role): boolean {
  const path = page.replace(/#.*/, '')
  if (path === PATHS.account) return true
  const names = Object.keys(EXPENSE_PATHS) as (keyof typeof EXPENSE_PATHS)[]
  const name = names.find((one) => matchPath(EXPENSE_PATHS[one], path))
  if (name === undefined) return false
  const needs = EXPENSE_NEEDS[name]
  return needs.length === 0 || needs.some((permission) => can([role], permission))
}

test('each notice opens a page that is open to whoever gets it, or none', () => {
  const pages = Object.entries(TOLD).flatMap(([kind, groups]) =>
    groups.flatMap(([roles, data = {}]) =>
      roles.map((role) => {
        const page = pageOf({ kind: kind as Notice['kind'], reportId: REPORT, data }, [role])
        return { what: [kind, ...Object.keys(data), role].join(' '), page, role }
      }),
    ),
  )
  expect(pages.filter(({ page, role }) => page !== null && !isOpen(page, role))).toEqual([])
  // The payments are not open to an administrator. One who can confirm the account is told so by another notice.
  expect(pages.filter(({ page }) => page === null).map(({ what }) => what)).toEqual([
    'bank-account-entered replaces admin',
    'bank-account-entered company replaces admin',
    'batch-cancelled admin',
  ])
})

test('a notice without a page is no link, and is marked as read where it stands', async () => {
  const user = userEvent.setup()
  const api = mockNotices(
    [
      notice('batch', 'batch-cancelled', 0, { data: { number: '3' } }),
      notice('theirs', 'bank-account-entered', 0, { data: { accountId: 'a', ...REPLACES } }),
      notice('own', 'bank-account-entered', 0, { data: { accountId: 'b' } }),
    ],
    { roles: ['admin'] },
  )
  const { location } = renderApp('/notices')
  const main = within(await screen.findByRole('main'))
  const theirs = (await main.findByText('A colleague changed their bank account')).closest('li')
  expect(theirs).toHaveTextContent('Check with them, or with accounting, that it is right.')
  expect(theirs).not.toHaveTextContent('tell an administrator')
  expect(main.getByRole('link', { name: /A new bank account was entered/ })).toHaveAttribute('href', '/account')
  expect(main.queryByRole('link', { name: /Payment 3|A colleague/ })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  const batch = main.getByText(/^Payment 3 was cancelled/).closest('li')
  await user.click(within(batch as HTMLElement).getByRole('button', { name: 'Mark as read' }))
  expect(await main.findByText('2 unread')).toBeInTheDocument()
  expect(within(batch as HTMLElement).queryByRole('button')).not.toBeInTheDocument()
  expect(batch).toHaveFocus()

  // The bell stays open: nobody has left.
  await user.click(await bell('Notices, 2 unread'))
  const panel = within(screen.getByRole('region', { name: 'Latest notices' }))
  await user.click(panel.getByRole('button', { name: 'Mark as read' }))
  expect(await bell('Notices, 1 unread')).toHaveAttribute('aria-expanded', 'true')
  expect(location()).toBe('/notices')
  expect(changesIn(api)).toEqual([
    ['POST /api/notices/read', { ids: ['batch'] }],
    ['POST /api/notices/read', { ids: ['theirs'] }],
  ])
})

test('the account of the company is not called that of whoever entered it', async () => {
  mockNotices(
    [
      notice('a', 'bank-account-entered', 0, { data: OF_COMPANY }),
      notice('b', 'bank-account-refused', 0, { data: OF_COMPANY }),
      notice('c', 'bank-account-entered', 0, { data: { ...OF_COMPANY, ...REPLACES } }),
    ],
    { roles: ['accountant'] },
  )
  renderApp('/notices')
  for (const words of [
    /A new bank account of the company was entered/,
    /The bank account of the company was not confirmed/,
    /The bank account of the company was changed/,
  ]) {
    expect(await screen.findByRole('link', { name: words })).toHaveAttribute('href', '/payments')
  }
})

test('without an answer the bell stays quiet, and says why once it is opened', async () => {
  const user = userEvent.setup()
  mockApi({ ...signedIn(['employee']), 'GET /api/notices': () => json({ code: 'UNKNOWN' }, 502) })
  renderApp('/account')
  await user.click(await bell('Notices, none unread'))
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Latest notices' })).toHaveTextContent(/Something went wrong/),
  )
})
