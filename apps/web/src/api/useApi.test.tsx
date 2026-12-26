import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../test/api-mock.ts'
import { api } from './client.ts'
import { useApi, usePolling } from './useApi.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A question whose answers the test gives, in the order it likes. */
function questions() {
  const asked: { about: string; answer: (answer: { data?: string; error?: unknown }) => Promise<void> }[] = []
  const ask = (about: string) =>
    new Promise<{ data?: string; error?: unknown }>((resolve) => {
      asked.push({ about, answer: (answer) => act(async () => resolve(answer)) })
    })
  return { asked, ask }
}

test('it gives what the API answers', async () => {
  mockApi({ 'GET /api/companies': () => json({ companies: [] }) })
  const { result } = renderHook(() => useApi(() => api.GET('/api/companies'), []))
  expect(result.current).toMatchObject({ data: null, code: null, loading: true })
  await waitFor(() => expect(result.current.loading).toBe(false))
  // Typed by the document of the API.
  expect(result.current.data?.companies).toEqual([])
  expect(result.current.code).toBeNull()
})

test('it gives the code of a refusal, and asks again on demand', async () => {
  let up = false
  mockApi({
    'GET /api/companies': () => (up ? json({ companies: [] }) : json({ code: 'RATE_LIMITED' }, 429)),
  })
  const { result } = renderHook(() => useApi(() => api.GET('/api/companies'), []))
  await waitFor(() => expect(result.current.code).toBe('RATE_LIMITED'))
  expect(result.current).toMatchObject({ data: null, loading: false })
  up = true
  await act(() => result.current.reload())
  expect(result.current).toMatchObject({ data: { companies: [] }, code: null, loading: false })
})

test('an answer that breaks off is a failure like another', async () => {
  const cut = () => Promise.reject(new TypeError('The connection was lost'))
  const { result } = renderHook(() => useApi(cut, []))
  await waitFor(() => expect(result.current).toMatchObject({ data: null, code: 'UNKNOWN', loading: false }))
})

test('an answer that comes after the page moved on is dropped', async () => {
  const { asked, ask } = questions()
  const { result, rerender } = renderHook(({ id }) => useApi(() => ask(id), [id]), { initialProps: { id: 'one' } })
  rerender({ id: 'two' })
  expect(asked.map(({ about }) => about)).toEqual(['one', 'two'])
  await asked[1]?.answer({ data: 'the second' })
  await asked[0]?.answer({ data: 'the first' })
  expect(result.current).toMatchObject({ data: 'the second', loading: false })
})

test('what was known of one thing is never shown for the next', async () => {
  const { asked, ask } = questions()
  const seen: [string, string | null][] = []
  const { rerender } = renderHook(
    ({ id }) => {
      const { data } = useApi(() => ask(id), [id])
      seen.push([id, data])
    },
    { initialProps: { id: 'one' } },
  )
  await asked[0]?.answer({ data: 'the first' })
  rerender({ id: 'two' })
  expect(seen).toContainEqual(['one', 'the first'])
  expect(seen.filter(([id, data]) => id === 'two' && data !== null)).toEqual([])
})

test('asking again keeps what is on the screen, also when it fails', async () => {
  const { asked, ask } = questions()
  const { result } = renderHook(() => useApi(() => ask('it'), []))
  await asked[0]?.answer({ data: 'before' })
  act(() => void result.current.reload())
  expect(result.current).toMatchObject({ data: 'before', loading: true })
  await asked[1]?.answer({ error: { code: 'UNKNOWN' } })
  expect(result.current).toMatchObject({ data: 'before', code: 'UNKNOWN', loading: false })
})

test('a page that asks again asks what it shows now', async () => {
  const { asked, ask } = questions()
  const { result, rerender } = renderHook(({ id }) => useApi(() => ask(id), [id]), { initialProps: { id: 'one' } })
  const { reload } = result.current
  rerender({ id: 'two' })
  act(() => void reload())
  expect(asked.at(-1)?.about).toBe('two')
})

function showTab(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

test('polling asks again and again, each time after the answer', async () => {
  vi.useFakeTimers()
  let answer = () => {}
  const ask = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)))
  const { unmount } = renderHook(() => usePolling(ask, 1000))
  expect(ask).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  expect(ask).toHaveBeenCalledTimes(1)
  // A slow server is not asked twice at once.
  await vi.advanceTimersByTimeAsync(5000)
  expect(ask).toHaveBeenCalledTimes(1)
  answer()
  await vi.advanceTimersByTimeAsync(1000)
  expect(ask).toHaveBeenCalledTimes(2)
  answer()
  unmount()
  await vi.advanceTimersByTimeAsync(5000)
  expect(ask).toHaveBeenCalledTimes(2)
})

test('polling rests while nobody looks, and catches up when they come back', async () => {
  vi.useFakeTimers()
  const ask = vi.fn()
  renderHook(() => usePolling(ask, 1000))
  showTab('hidden')
  await vi.advanceTimersByTimeAsync(5000)
  expect(ask).not.toHaveBeenCalled()
  showTab('visible')
  expect(ask).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(ask).toHaveBeenCalledTimes(2)
})

test('polling stops when there is nothing left to wait for', async () => {
  vi.useFakeTimers()
  const ask = vi.fn()
  const { rerender } = renderHook(({ every }: { every: number | null }) => usePolling(ask, every), {
    initialProps: { every: 1000 as number | null },
  })
  await vi.advanceTimersByTimeAsync(1000)
  rerender({ every: null })
  await vi.advanceTimersByTimeAsync(5000)
  expect(ask).toHaveBeenCalledTimes(1)
})
