import type { Config } from './config.ts'
import { errorCode } from './error-code.ts'
import { createMailer } from './jobs/email.ts'
import type { Outbox } from './jobs/outbox.ts'
import { type ErrorLog, type Queue, type QueueOptions, startQueue } from './jobs/queue.ts'

/**
 * Work that is done again and again while the server runs. `name` is what the log calls it. With `atOnce` it is also done
 * as soon as the server is up, instead of after the first wait.
 */
export type PeriodicTask = { name: string; everySeconds: number; atOnce?: boolean; run: () => Promise<void> }

export type BackgroundWork = {
  /**
   * Starts nothing more, and waits for what the outbox hands over and for the running jobs, a sending included. A job
   * that takes longer than the queue waits is named in the log.
   */
  stop(): Promise<void>
}

const RECONNECT_AFTER_MS = 5_000
const OUTBOX_EVERY_SECONDS = 30

/**
 * Starts what the server does beside answering requests: the job queue, the sending of emails, the passes of the
 * outbox and the periodic tasks.
 *
 * It resolves after the first attempt to start the queue and never rejects. Without its queue the server still
 * answers, and what it wants to send waits in the outbox while the queue is tried again.
 */
export async function startBackgroundWork(parts: {
  config: Config
  outbox: Outbox
  log: ErrorLog
  tasks?: PeriodicTask[]
  queueOptions?: QueueOptions
}): Promise<BackgroundWork> {
  const { config, outbox, log } = parts
  let stopped = false
  let reconnection: NodeJS.Timeout | undefined
  let disconnect: (() => Promise<void>) | undefined
  let connecting: Promise<void> | undefined
  let stopping: Promise<void> | undefined

  /** Runs a task, unless its last run has not ended. */
  function runner(task: PeriodicTask): () => Promise<void> {
    let running = false
    return async () => {
      if (running) return
      running = true
      try {
        await task.run()
      } catch (error) {
        log.error({ task: task.name, code: errorCode(error) }, 'A periodic task failed')
      } finally {
        running = false
      }
    }
  }

  const passOutbox = runner({
    name: 'outbox',
    everySeconds: OUTBOX_EVERY_SECONDS,
    run: async () => void (await outbox.dispatch()),
  })

  async function connect(): Promise<void> {
    let queue: Queue | undefined
    try {
      queue = await startQueue(config.jobsDatabaseUrl, log, parts.queueOptions)
      if (stopped) return await queue.stop()
      const started = queue
      const mailer = createMailer(config.smtpUrl, config.mailFrom)
      await outbox.connect(started, mailer)
      disconnect = async () => {
        // In this order: what is being handed over still needs the queue, and a running job the mailer.
        await outbox.disconnect()
        await started.stop().catch((error: unknown) => {
          log.error({ code: errorCode(error) }, 'The job queue did not stop properly')
        })
        mailer.close()
      }
    } catch (error) {
      await outbox.disconnect()
      await queue?.stop().catch(() => {})
      if (stopped) return
      log.error({ code: errorCode(error) }, 'The job queue could not start. It is tried again')
      reconnection = setTimeout(() => {
        connecting = connect()
      }, RECONNECT_AFTER_MS)
      return
    }
    if (!stopped) void passOutbox()
  }

  const timers = (parts.tasks ?? []).map((task) => {
    const run = runner(task)
    if (task.atOnce) void run()
    return setInterval(run, task.everySeconds * 1000)
  })
  timers.push(setInterval(passOutbox, OUTBOX_EVERY_SECONDS * 1000))
  connecting = connect()
  await connecting

  async function stop(): Promise<void> {
    stopped = true
    for (const timer of timers) clearInterval(timer)
    clearTimeout(reconnection)
    // An attempt to start the queue ends by itself, and may have started it.
    await connecting
    await disconnect?.()
  }

  return {
    stop: () => {
      stopping ??= stop()
      return stopping
    },
  }
}
