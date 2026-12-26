import { afterEach, expect, test, vi } from 'vitest'
import { acme } from '../../../../test/acme-answers.ts'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { eraseInBatches } from './eraseInBatches.ts'

afterEach(() => {
  vi.useRealTimers()
})

test('a long erasure leaves time between its requests, and can be stopped in it', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let reports = 3600
  let isStopped = false
  const { calls } = mockApi({
    'GET /api/privacy/retention': () => json({ reports, others: 0 }),
    'POST /api/privacy/erase': () => {
      reports -= 300
      return json({ reports: 300, expenses: 300, receipts: 300, more: reports > 0 })
    },
  })
  const batches = () => calls.filter(({ key }) => key === 'POST /api/privacy/erase').length
  const onBatch = vi.fn()
  const erasure = eraseInBatches(acme.id, { reports, others: 0 }, { proof: {}, onBatch, isStopped: () => isStopped })

  await vi.waitFor(() => expect(onBatch).toHaveBeenCalledTimes(10))
  await vi.advanceTimersByTimeAsync(2000)
  expect(batches()).toBe(10)
  await vi.advanceTimersByTimeAsync(2000)
  await vi.waitFor(() => expect(onBatch).toHaveBeenCalledTimes(11))
  isStopped = true
  await vi.advanceTimersByTimeAsync(4000)
  expect(await erasure).toEqual({ gone: { reports: 3300, expenses: 3300, receipts: 3300 } })
  expect(batches()).toBe(11)
})
