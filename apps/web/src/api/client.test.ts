import { beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../test/api-mock.ts'
import { api, currentCompanyId, inCompany, onRefusal, setCompanyId, setUserId } from './client.ts'
import { codeOf } from './errors.ts'

beforeEach(() => setUserId(null))

test('a request names the company of the tab, and none when there is none', async () => {
  const { calls } = mockApi({ 'GET /api/members': () => json({ members: [] }) })
  await api.GET('/api/members')
  setCompanyId('a-company')
  expect(currentCompanyId()).toBe('a-company')
  await api.GET('/api/members')
  setCompanyId(null)
  expect(currentCompanyId()).toBeNull()
  expect(calls.map((call) => call.company)).toEqual([null, 'a-company'])
})

test('a request that belongs to one company names it, whichever the tab is in', async () => {
  const { calls } = mockApi({ 'GET /api/members': () => json({ members: [] }) })
  setCompanyId('another-company')
  await api.GET('/api/members', { headers: inCompany('a-company') })
  expect(calls.map((call) => call.company)).toEqual(['a-company'])
})

test('a request says whose page it comes from, but not the one that asks who is signed in', async () => {
  const named: (string | null)[] = []
  const answer = (_: unknown, request: Request) => {
    named.push(request.headers.get('X-User-Id'))
    return json({})
  }
  mockApi({ 'GET /api/members': answer, 'POST /api/session/sign-out': answer, 'GET /api/session': answer })
  await api.GET('/api/members')
  setUserId('ada')
  await api.GET('/api/members')
  await api.POST('/api/session/sign-out')
  await api.GET('/api/session')
  expect(named).toEqual([null, 'ada', 'ada', null])
})

test.each([
  ['someone else', 'bob'],
  ['nobody', null],
])('an answer that comes when the tab is that of %s stops the page that asked', async (_, next) => {
  const heard = vi.fn()
  const stop = onRefusal(heard)
  setUserId('ada')
  mockApi({
    'GET /api/members': () => {
      setUserId(next)
      return json({ members: [] })
    },
  })
  const { data, error } = await api.GET('/api/members')
  stop()
  expect([data, codeOf(error)]).toEqual([undefined, 'SESSION_CHANGED'])
  // The app knows already who has the session.
  expect(heard).not.toHaveBeenCalled()
})

test('cookies go to our own site only', async () => {
  let credentials: string | undefined
  mockApi({
    'GET /api/session': (_, request) => {
      credentials = request.credentials
      return json({ code: 'UNAUTHENTICATED' }, 401)
    },
  })
  await api.GET('/api/session')
  expect(credentials).toBe('same-origin')
})

test('a refusal keeps its code and what goes with it', async () => {
  mockApi({ 'POST /api/session/sign-out': () => json({ code: 'RATE_LIMITED', retryAfter: 30 }, 429) })
  const { error } = await api.POST('/api/session/sign-out')
  expect(error).toEqual({ code: 'RATE_LIMITED', retryAfter: 30 })
})

test.each([
  ['a page of a proxy', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
  ['an empty answer', () => new Response(null, { status: 503 })],
  ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
])('%s is a failure with the code UNKNOWN', async (_, answer) => {
  mockApi({ 'GET /api/session': answer })
  const { data, error } = await api.GET('/api/session')
  expect(data).toBeUndefined()
  expect(codeOf(error)).toBe('UNKNOWN')
})

test('the code of an error is its own, or UNKNOWN', () => {
  expect(codeOf({ code: 'LAST_ADMIN' })).toBe('LAST_ADMIN')
  for (const error of [undefined, null, 'LAST_ADMIN', {}, { code: 7 }, new Error('LAST_ADMIN')]) {
    expect(codeOf(error)).toBe('UNKNOWN')
  }
})
