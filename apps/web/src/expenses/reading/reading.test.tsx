import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type StoredReceipt, useReading } from './useReading.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

type Options = Parameters<typeof useReading>[0]
const receipt = (state: 'pending' | 'ready' | 'failed', reading: string | null = null, id = 'one') =>
  ({ id, preview: { state }, reading: reading && { state: reading, reason: null, fields: null } }) as StoredReceipt
const start = (options: Partial<Options>) =>
  renderHook((props: Options) => useReading(props), {
    initialProps: { receipt: null, isNew: false, isOn: true, reload: async () => {}, ...options },
  })

test.each<[string, StoredReceipt | null, boolean | null, string]>([
  ['there is no receipt', null, true, 'off'],
  ['its pages are being made', receipt('pending'), true, 'waiting'],
  ['nobody knows yet whether receipts are read', receipt('pending'), null, 'off'],
  ['receipts are not read', receipt('pending'), false, 'unread'],
  ['its pages were made and no reading began', receipt('ready'), true, 'unread'],
  ['it is being read', receipt('ready', 'running'), true, 'waiting'],
  ['it was read before the key was taken away', receipt('ready', 'done'), false, 'done'],
])('when %s', (_, given, isOn, state) => {
  expect(start({ receipt: given, isOn }).result.current.state).toBe(state)
})

test('the receipt is asked for again until it is read, and less often once that takes long', async () => {
  const reload = vi.fn(async () => {})
  const given = { isNew: true, isOn: true, reload }
  const { rerender, result } = start({ ...given, receipt: receipt('ready', 'waiting') })
  await act(() => vi.advanceTimersByTimeAsync(20_100))
  expect(reload).toHaveBeenCalledTimes(10)
  expect(result.current.isLate).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(20_100))
  expect(reload).toHaveBeenCalledTimes(12)
  rerender({ ...given, receipt: receipt('ready', 'done') })
  expect(result.current).toMatchObject({ state: 'done', isInTime: false })
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  expect(reload).toHaveBeenCalledTimes(12)
})

test('an answer is in time for whoever waited for it, and not for whoever finds it there', () => {
  const found = start({ receipt: receipt('ready', 'done') })
  expect(found.result.current.isInTime).toBe(false)
  const waited = start({ receipt: receipt('ready', 'running') })
  waited.rerender({ receipt: receipt('ready', 'done'), isNew: false, isOn: true, reload: async () => {} })
  expect(waited.result.current.isInTime).toBe(true)
  // So quick that nobody saw it wait.
  expect(start({ receipt: receipt('ready', 'done'), isNew: true }).result.current.isInTime).toBe(true)
})
