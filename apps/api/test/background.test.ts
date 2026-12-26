import { expect, onTestFinished, test, vi } from 'vitest'
import { startBackgroundWork } from '../src/background.ts'
import { loadConfig } from '../src/config.ts'
import type { Outbox } from '../src/jobs/outbox.ts'
import { valid } from './valid-env.ts'

// Nothing listens there, so the queue never starts: periodic work does not depend on it.
const config = loadConfig({ ...valid, JOBS_DATABASE_URL: 'postgres://reimbear_jobs:x@127.0.0.1:9/none' })

const unused = async () => {}
const outbox: Outbox = {
  queueEmail: unused,
  queueWork: unused,
  queueJob: unused,
  handle: () => {},
  handleJob: () => {},
  connect: unused,
  disconnect: unused,
  dispatch: async () => 0,
  dispatchSoon: () => {},
}

test('a task that asks for it runs at once, and not only after the first wait', async () => {
  const runs: string[] = []
  const task = (name: string) => ({ name, everySeconds: 60, run: async () => void runs.push(name) })
  const tasks = [{ ...task('rates'), atOnce: true }, task('clean-up')]
  const work = await startBackgroundWork({ config, outbox, log: { error: vi.fn() }, tasks })
  onTestFinished(() => work.stop())
  expect(runs).toEqual(['rates'])
})

test('each task runs on its interval, never over itself, and its failures are logged by name', async () => {
  const log = { error: vi.fn() }
  let running = 0
  let most = 0
  let runs = 0
  const tasks = [
    {
      name: 'clean-up',
      everySeconds: 0.05,
      run: async () => Promise.reject(Object.assign(new Error('x@example.com'), { code: '42501' })),
    },
    {
      name: 'slow',
      everySeconds: 0.05,
      run: async () => {
        runs++
        most = Math.max(most, ++running)
        await new Promise((resolve) => setTimeout(resolve, 120))
        running--
      },
    },
  ]
  const work = await startBackgroundWork({ config, outbox, log, tasks })
  onTestFinished(() => work.stop())

  await expect.poll(() => runs).toBeGreaterThan(2)
  expect(most).toBe(1)
  expect(log.error).toHaveBeenCalledWith({ task: 'clean-up', code: '42501' }, 'A periodic task failed')
  expect(JSON.stringify(log.error.mock.calls)).not.toContain('x@example.com')

  await work.stop()
  const before = runs
  log.error.mockClear()
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(runs).toBe(before)
  expect(log.error).not.toHaveBeenCalled()
})
