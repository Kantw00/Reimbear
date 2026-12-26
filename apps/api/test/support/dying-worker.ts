import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createDb } from '../../src/db/client.ts'
import { createOutbox } from '../../src/jobs/outbox.ts'
import { type QueueOptions, startQueue } from '../../src/jobs/queue.ts'
import { key } from '../valid-env.ts'

type Settings = { authUrl: string; jobsUrl: string; options: QueueOptions }

/**
 * Runs a process that takes over the outbox of a database, and that kills itself as soon as it holds a job: an email,
 * before it is sent, or a receipt to prepare. Returns the signal that ended it.
 */
export async function runDyingWorker(
  database: { authUrl: string; jobsUrl: string },
  options: QueueOptions,
): Promise<NodeJS.Signals | null> {
  const settings: Settings = { authUrl: database.authUrl, jobsUrl: database.jobsUrl, options }
  const child = spawn(process.execPath, ['--conditions=development', fileURLToPath(import.meta.url)], {
    env: { ...process.env, DYING_WORKER: JSON.stringify(settings) },
    stdio: ['ignore', 'ignore', 'inherit'],
    // A process that never gets the job is stopped with another signal than the one it uses itself.
    timeout: 20_000,
  })
  const [, signal] = await once(child, 'exit')
  return signal
}

async function takeOneJobAndDie(): Promise<void> {
  const { authUrl, jobsUrl, options }: Settings = JSON.parse(process.env.DYING_WORKER ?? '')
  const log = { error: (fields: object, message: string) => console.error(message, fields) }
  const outbox = createOutbox(createDb(authUrl), key, log)
  const die = async () => {
    process.kill(process.pid, 'SIGKILL')
    // The signal is handled a moment later: without this, the job could still be reported as done.
    await new Promise(() => {})
  }
  outbox.handleJob('receipt.prepare', die)
  await outbox.connect(await startQueue(jobsUrl, log, options), { send: die, close: () => {} })
  await outbox.dispatch()
}

if (import.meta.main) await takeOneJobAndDie()
