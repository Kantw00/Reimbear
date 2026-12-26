import { type JobResult, type JobWithMetadata, PgBoss } from 'pg-boss'
import { errorCode } from '../error-code.ts'
import { withinTime } from './time-limit.ts'

/** Where failures that concern no request are reported. The logger of the server is one. */
export type ErrorLog = { error(fields: object, message: string): void }

/** Shorter times, for tests. */
export type QueueOptions = {
  /** How long an idle worker waits before it looks for a job again. */
  pollingIntervalSeconds?: number
  /** How long a failed job waits for its second attempt. The wait of an email doubles after each one. */
  retryDelaySeconds?: number
  /** How long a job may run. After that its worker is taken for dead, and the job is given to another. */
  expireInSeconds?: number
  /** How often jobs that ran for too long are looked for. */
  superviseIntervalSeconds?: number
  /** How long `stop` waits for the running jobs. */
  stopTimeoutSeconds?: number
}

/** Thrown by a handler whose job can never succeed: the job is given up at once, whatever attempts it has left. */
export class JobGivenUp extends Error {
  override readonly name = 'JobGivenUp'
}

export type QueueName = 'email' | 'receipt.prepare' | 'reading.run'

/** One run of a job. */
export type Attempt = {
  /** 1 for the first. */
  number: number
  /** Whether the job is given up if this run fails. */
  last: boolean
  /** Aborts when the time of the job is nearly over, and when the queue stops without waiting any longer. */
  signal: AbortSignal
}

/** The queues of the server. A job is run at least once: when its worker dies, it is run again. */
export type Queue = {
  /** Adds a job. Does nothing if there is one with this id already. The highest `priority` runs first, 0 by default. */
  send(queue: QueueName, job: { id: string; payload: string; priority?: number }): Promise<void>
  /**
   * Runs the jobs of a queue. A job whose handler fails is tried again later, and its error is stored. When
   * `attempt.last` is true, or the error is a `JobGivenUp`, a job that fails is given up instead. A handler that goes
   * on after its time is left behind: its job counts as failed, and the next one starts.
   */
  work(queue: QueueName, handler: (payload: string, id: string, attempt: Attempt) => Promise<void>): Promise<void>
  /** Lets the running jobs finish, for up to 30 seconds, and closes the connections. It logs the jobs that did not. */
  stop(): Promise<void>
}

type QueueSettings = {
  /** How many of its jobs this process runs at the same time. */
  atOnce: number
  /** How long a job may run. After that its worker is taken for dead, and the job is given to another. */
  expireInSeconds: number
  /** How often a job is tried again. */
  retryLimit: number
  /** The wait before each retry, or the first of the waits that double up to one hour. */
  waits: readonly [number, ...number[]] | { doubledFrom: number }
}

const QUEUES: Record<QueueName, QueueSettings> = {
  // Nothing else sends an email whose job is given up, so this has to outlast an outage of the mail server. The first
  // seven waits take about an hour together, and each of the others takes one hour: two days in all. A sending ends by
  // itself after 90 seconds.
  email: { atOnce: 1, expireInSeconds: 120, retryLimit: 54, waits: { doubledFrom: 30 } },
  // Opening a large image or document takes a lot of memory, so never two of them.
  'receipt.prepare': { atOnce: 1, expireInSeconds: 60, retryLimit: 3, waits: [30, 120, 600] },
  // Mostly waiting for the answer of another service.
  'reading.run': { atOnce: 4, expireInSeconds: 90, retryLimit: 3, waits: [30, 120, 600] },
}
const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[]

/**
 * The parts of the time of a job after which its handler is told to end, and after which it is left behind. In between
 * it can write down that it failed. Both come before the job expires, so that it is still ours to settle.
 */
const TELL_TO_END_AT = 0.9
const LEAVE_BEHIND_AT = 0.95

type StoredJob = JobWithMetadata<{ payload: string }>

/**
 * Connects to the queue, which creates or upgrades its tables in the schema `pgboss`. Throws when the database cannot
 * be reached, and leaves nothing open then.
 */
export async function startQueue(jobsUrl: string, log: ErrorLog, options: QueueOptions = {}): Promise<Queue> {
  const superviseIntervalSeconds = options.superviseIntervalSeconds ?? 60
  const boss = new PgBoss({
    connectionString: jobsUrl,
    schema: 'pgboss',
    // The migrations create the schema: the role of the queue may not.
    createSchema: false,
    max: 4,
    connectionTimeoutMillis: 5000,
    superviseIntervalSeconds,
    // A pass of the supervisor leaves out a queue that was looked at more recently than this.
    monitorIntervalSeconds: superviseIntervalSeconds,
    // How often finished jobs that are old enough are deleted. The default is a day, on top of the day that they are
    // kept, and an email holds its link for as long as its job.
    maintenanceIntervalSeconds: 3600,
  })
  // Without a listener, an error that no call is there to receive would stop the process.
  boss.on('error', (error) => log.error({ code: errorCode(error) }, 'The job queue reported an error'))

  try {
    await boss.start()
    for (const name of QUEUE_NAMES) {
      const { expireInSeconds, retryLimit, waits } = QUEUES[name]
      const doubled = 'doubledFrom' in waits
      const settings = {
        retryLimit,
        // For fixed waits, this is the one of a job whose worker died.
        retryDelay: options.retryDelaySeconds ?? (doubled ? waits.doubledFrom : waits[0]),
        retryBackoff: doubled,
        ...(doubled && { retryDelayMax: 3600 }),
        expireInSeconds: options.expireInSeconds ?? expireInSeconds,
        deleteAfterSeconds: 86400,
      }
      await boss.createQueue(name, settings)
      // The line above leaves a queue that exists as it is, with the settings of the version that made it.
      await boss.updateQueue(name, settings)
    }
  } catch (error) {
    await boss.stop({ graceful: false }).catch(() => {})
    throw error
  }

  let stopping = false
  const cutShort: string[] = []

  async function run(name: QueueName, job: StoredJob, handler: Parameters<Queue['work']>[1]): Promise<JobResult> {
    const last = job.retryCount >= job.retryLimit
    const timeMs = job.expireInSeconds * 1000
    const nearlyOver = new AbortController()
    const tellToEnd = setTimeout(() => nearlyOver.abort(), timeMs * TELL_TO_END_AT)
    const attempt = {
      number: job.retryCount + 1,
      last,
      signal: AbortSignal.any([job.signal, nearlyOver.signal]),
    }
    // The signal of pg-boss also aborts when the job ends, which is why this stops listening first.
    const noteCutShort = () => {
      if (stopping) cutShort.push(job.id)
    }
    job.signal.addEventListener('abort', noteCutShort)
    let ended = false
    const handled = handler(job.data.payload, job.id, attempt).finally(() => {
      ended = true
    })
    try {
      await withinTime(timeMs * LEAVE_BEHIND_AT, handled)
      return { id: job.id, status: 'completed' }
    } catch (error) {
      if (!ended) {
        log.error({ job: job.id, queue: name, code: errorCode(error) }, 'A job did not end in time and is left behind')
      }
      // What pg-boss calls a dead letter is a job that failed for good. No other queue receives it.
      if (error instanceof JobGivenUp) return { id: job.id, status: 'deadletter', output: error }
      if (!last && (await failWithItsWait(name, job, error))) return { id: job.id, status: 'completed' }
      return { id: job.id, status: 'failed', output: error }
    } finally {
      clearTimeout(tellToEnd)
      job.signal.removeEventListener('abort', noteCutShort)
    }
  }

  /**
   * Fails a job whose queue has fixed waits, and gives it the one of its next attempt: pg-boss only knows one wait, or
   * waits that double. Returns whether the job is settled, and what is reported about it afterwards then changes nothing.
   */
  async function failWithItsWait(name: QueueName, job: StoredJob, error: unknown): Promise<boolean> {
    const { waits } = QUEUES[name]
    if ('doubledFrom' in waits) return false
    const { affected } = await boss.fail(name, { id: job.id, retryCount: job.retryCount }, error)
    const wait = options.retryDelaySeconds ?? waits[job.retryCount]
    // Until the second statement the job waits as long as before its first retry, so no worker takes it in between.
    if (affected > 0 && wait) await boss.update(name, undefined, { id: job.id, startAfter: wait })
    return true
  }

  return {
    send: async (name, { id, payload, priority = 0 }) => {
      await boss.send(name, { payload }, { id, priority })
    },
    work: async (name, handler) => {
      await boss.work(
        name,
        {
          batchSize: 1,
          localConcurrency: QUEUES[name].atOnce,
          pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2,
          // Goes on without a pause while there are jobs.
          burstWhenBatchFull: true,
          // Gives the number of the attempt and the limit.
          includeMetadata: true,
          perJobResults: true,
        },
        (jobs: StoredJob[]) => Promise.all(jobs.map((job) => run(name, job, handler))),
      )
    },
    stop: async () => {
      stopping = true
      await boss.stop({ timeout: (options.stopTimeoutSeconds ?? 30) * 1000 })
      const jobs = cutShort.splice(0)
      if (jobs.length > 0)
        log.error({ jobs }, 'The job queue stopped before these jobs had ended, which counts as a failed attempt')
    },
  }
}
