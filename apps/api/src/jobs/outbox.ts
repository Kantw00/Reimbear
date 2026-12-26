import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { integer, pgSchema, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { decryptSecret, deriveKey, encryptSecret } from '../crypto/secrets.ts'
import type { Db, Tx } from '../db/client.ts'
import { errorCode } from '../error-code.ts'
import { type EmailMessage, isRecipientRefused, isUrgent, type Mailer } from './email.ts'
import { type Attempt, type ErrorLog, JobGivenUp, type Queue } from './queue.ts'
import { withinTime } from './time-limit.ts'

const KINDS = ['email', 'account-event', 'password-forgot', 'job', 'refused-sign-in'] as const

/** Declared for its types. A migration creates the table. */
export const outboxRow = pgSchema('auth').table('outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind', { enum: KINDS }).notNull(),
  payloadEncrypted: text('payload_encrypted').notNull(),
  priority: smallint('priority').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
})

/** What can happen to an account that its owner, or the administrators of its companies, are told about. */
export type AccountAction =
  | 'name.changed'
  | 'password.changed'
  | 'password.reset'
  | 'second-factor.enrolled'
  | 'second-factor.reset'
  | 'second-factor.reset-by-operator'
  | 'second-factor.recovery-codes-renewed'
  | 'sign-in.repeated-failures'

/** Work that needs more than the transaction of the change can do, such as finding every company of a person. */
export type OutboxWork =
  /** `data` is what the log says of the event beside whose it is, such as the two names of a change of name. */
  | { kind: 'account-event'; userId: string; action: AccountAction; data?: Record<string, string> }
  /** `invitedTo` is the company of the invitation with which the link was asked for. */
  | { kind: 'password-forgot'; email: string; invitedTo?: string }
  /** `unverifiedUserId` is who gave the right password without having confirmed their address, or null. */
  | { kind: 'refused-sign-in'; unverifiedUserId: string | null }

/** Work that takes long or can fail, and that the job queue runs. It holds ids only: its handler reads the rest. */
export type Job =
  | { kind: 'receipt.prepare'; companyId: string; receiptId: string }
  | { kind: 'reading.run'; companyId: string; readingId: string }

/**
 * Emails, jobs and work that must happen if a change is committed, and only then. They are written in the transaction
 * of the change, and handed over afterwards: an email or a job to the job queue, and work to its handler. The
 * transaction is one of the identity role or of the business role.
 */
export type Outbox = {
  /**
   * Writes an email in the transaction of the change that it tells about. One about an account leaves before every
   * notice that waits, here and in the queue.
   */
  queueEmail(tx: Tx, message: EmailMessage): Promise<void>
  queueWork(tx: Tx, work: OutboxWork): Promise<void>
  /**
   * Writes a job in the transaction of the change that asks for it. Among the jobs of one kind that wait, those with
   * the highest `priority` run first, 0 unless it is given, and then the oldest.
   */
  queueJob(tx: Tx, job: Job, options?: { priority?: number }): Promise<void>
  /**
   * Names what does the work of one kind. Until then that work waits. A handler can run twice for the same work,
   * and one that takes longer than 30 seconds counts as failed. It runs during a pass, so when it queued something it
   * ends with `dispatchSoon`, and never waits for `dispatch`.
   */
  handle<K extends OutboxWork['kind']>(
    kind: K,
    handler: (work: Extract<OutboxWork, { kind: K }>) => Promise<void>,
  ): void
  /**
   * Names what runs the jobs of one kind. Until then those jobs wait in the queue. A handler can run twice for the same
   * job, even at the same time, and must bear it. When it fails the job is tried again, unless `attempt.last` is true.
   * It ends soon after `attempt.signal` aborts, which leaves it a few seconds to write down that it failed.
   */
  handleJob<K extends Job['kind']>(
    kind: K,
    handler: (job: Extract<Job, { kind: K }>, attempt: Attempt) => Promise<void>,
  ): void
  /** Sends the emails through this queue and this mailer from now on. Until then nothing is handed over. */
  connect(queue: Queue, mailer: Mailer): Promise<void>
  /**
   * Hands nothing over from now on, until `connect` is called again, and waits for what is being handed over. Call it
   * before the queue stops.
   */
  disconnect(): Promise<void>
  /** Hands over everything that is due, and returns how many rows were handed over. */
  dispatch(): Promise<number>
  /** Hands over what is due in a moment. For a route after its transaction: it does not wait, and never throws. */
  dispatchSoon(): void
}

/** How many rows a pass takes at a time. The others stay free for another process meanwhile. */
const ROWS_PER_CLAIM = 50

/**
 * How long each step of a pass may take: a query, or the handler of one row. The passes of a process follow each other,
 * so without a limit one step that never ends would hold up everything that is queued after it.
 */
const TIME_LIMIT_MS = 30_000

/** From this failure on, each one is reported: the row has then been waiting for more than an hour. */
const REPORTED_FROM_ATTEMPT = 10

/** The payload of a row of the kind `job`. */
type QueuedJob = { job: Job; priority: number }

type ClaimedRow = {
  id: string
  kind: (typeof KINDS)[number]
  payload_encrypted: string
  priority: number
  attempts: number
}

/** That of what somebody waits for: see `isUrgent`. Work about an account ends in such an email. */
const URGENT = 1
const ORDINARY = 0

export function createOutbox(
  authDb: Db,
  masterKey: Buffer,
  log: ErrorLog,
  options: { timeLimitMs?: number } = {},
): Outbox {
  const timeLimitMs = options.timeLimitMs ?? TIME_LIMIT_MS
  const key = deriveKey(masterKey, 'outbox')
  const handlers = new Map<string, (work: OutboxWork) => Promise<void>>()
  const jobHandlers = new Map<Job['kind'], (job: Job, attempt: Attempt) => Promise<void>>()
  let queue: Queue | undefined

  // What the queue holds is the text of the row, under the same id.
  const contextOf = (id: string) => `outbox:${id}`
  const open = (id: string, payload: string): unknown => JSON.parse(decryptSecret(key, payload, contextOf(id)))

  async function add(
    tx: Tx,
    kind: ClaimedRow['kind'],
    content: EmailMessage | OutboxWork | QueuedJob,
    priority: number,
  ): Promise<void> {
    const id = randomUUID()
    const payloadEncrypted = encryptSecret(key, JSON.stringify(content), contextOf(id))
    await tx.insert(outboxRow).values({ id, kind, payloadEncrypted, priority })
  }

  /**
   * Takes the rows that are due, so that no other process has them, and sets when each is due again in case it is not
   * handed over. This is one statement, committed at once: a handler opens transactions of its own, and would wait
   * for a connection that a transaction here could be holding.
   */
  async function claim(kinds: string[]): Promise<ClaimedRow[]> {
    const claimed = await authDb.execute<ClaimedRow>(sql`
      with due as materialized (
        select id from auth.outbox
        where dispatched_at is null and next_attempt_at <= now() and kind in ${kinds}
        order by priority desc, created_at
        limit ${ROWS_PER_CLAIM}
        for update skip locked
      ), claimed as (
        update auth.outbox
        set attempts = attempts + 1,
            -- 30 seconds, doubled at each attempt. The seventh doubling already passes the hour.
            next_attempt_at = now() + least(interval '1 hour', interval '30 seconds' * power(2, least(attempts, 7)))
        where id in (select id from due)
        returning id, kind, payload_encrypted, priority, attempts, created_at
      )
      select id, kind, payload_encrypted, priority, attempts from claimed order by priority desc, created_at`)
    return claimed.rows
  }

  async function handOver(row: ClaimedRow, jobs: Queue): Promise<void> {
    const { id, payload_encrypted: payload } = row
    if (row.kind === 'email') return jobs.send('email', { id, payload, priority: row.priority })
    if (row.kind === 'job') {
      const { job, priority } = open(id, payload) as QueuedJob
      return jobs.send(job.kind, { id, payload, priority })
    }
    const handler = handlers.get(row.kind)
    if (!handler) throw new Error('This kind of work has no handler')
    await handler(open(id, payload) as OutboxWork)
  }

  async function markDispatched(row: ClaimedRow): Promise<void> {
    await authDb.update(outboxRow).set({ dispatchedAt: sql`now()` }).where(eq(outboxRow.id, row.id))
  }

  /**
   * Goes on until nothing is due. The priority of a job counts only once the job is in the queue, so a backlog that
   * stayed here would hold up what was queued after it. A row that fails is due again later, which ends the pass.
   */
  async function pass(): Promise<number> {
    const jobs = queue
    let marked = 0
    let claimed = ROWS_PER_CLAIM
    while (jobs && queue === jobs && claimed === ROWS_PER_CLAIM) {
      const rows = await withinTime(timeLimitMs, claim(['email', 'job', ...handlers.keys()]))
      claimed = rows.length
      marked += await handOverAll(rows, jobs)
    }
    return marked
  }

  /** Returns how many of the rows were handed over. */
  async function handOverAll(rows: ClaimedRow[], jobs: Queue): Promise<number> {
    let marked = 0
    for (const row of rows) {
      // Disconnected during the pass. The other rows are due again in a moment, for the next process.
      if (queue !== jobs) break
      try {
        await withinTime(timeLimitMs, handOver(row, jobs))
        await withinTime(timeLimitMs, markDispatched(row))
        marked++
      } catch (error) {
        if (row.attempts >= REPORTED_FROM_ATTEMPT) {
          const fields = { row: row.id, kind: row.kind, attempts: row.attempts, code: errorCode(error) }
          log.error(fields, 'A row of the outbox keeps failing. It is tried again every hour')
        }
      }
    }
    return marked
  }

  // Each pass starts when the one before it has ended.
  let lastPass: Promise<unknown> = Promise.resolve()
  function afterLastPass(run: () => Promise<number>): Promise<number> {
    const result = lastPass.then(run)
    lastPass = result.catch(() => {})
    return result
  }

  let passIsWaiting = false

  /** Lets a queue run the jobs of one kind, each with the handler that the kind has at that moment. */
  function workOn(kind: Job['kind'], jobs: Queue): Promise<void> {
    return jobs.work(kind, async (payload, id, attempt) => {
      try {
        await jobHandlers.get(kind)?.((open(id, payload) as QueuedJob).job, attempt)
      } catch (error) {
        const code = errorCode(error)
        const outcome = attempt.last ? ' and is given up. It is not tried again' : '. It is tried again later'
        log.error({ job: id, kind, code }, `A job failed${outcome}`)
        // As for an email: the queue stores this error, and the first one can hold what a person wrote.
        throw new Error(`The job failed (${code})`)
      }
    })
  }

  return {
    queueEmail: (tx, message) => add(tx, 'email', message, isUrgent(message) ? URGENT : ORDINARY),
    queueWork: (tx, work) => add(tx, work.kind, work, URGENT),
    queueJob: async (tx, job, { priority = 0 } = {}) => {
      if (!Number.isSafeInteger(priority)) throw new Error('The priority of a job must be a whole number')
      // The queue goes by the priority of the job, among those of its kind.
      await add(tx, 'job', { job, priority }, ORDINARY)
    },
    handle: (kind, handler) => {
      // A handler is only given rows of its kind.
      handlers.set(kind, handler as (work: OutboxWork) => Promise<void>)
    },
    handleJob: (kind, handler) => {
      const isNew = !jobHandlers.has(kind)
      // A handler is only given jobs of its kind.
      jobHandlers.set(kind, handler as (job: Job, attempt: Attempt) => Promise<void>)
      if (isNew && queue) {
        workOn(kind, queue).catch((error: unknown) => {
          log.error({ kind, code: errorCode(error) }, 'The jobs of one kind could not be started')
        })
      }
    },
    connect: async (newQueue, mailer) => {
      await newQueue.work('email', async (payload, id, attempt) => {
        try {
          await mailer.send(open(id, payload) as EmailMessage)
        } catch (error) {
          const code = errorCode(error)
          if (isRecipientRefused(error)) {
            log.error({ job: id, code }, 'The mail server refuses the address of an email, which is given up')
            throw new JobGivenUp(`The mail server refuses the address (${code})`)
          }
          const outcome = attempt.last ? ' and is given up. It is not tried again' : '. It is tried again later'
          log.error({ job: id, code }, `An email could not be sent${outcome}`)
          // The queue stores what it is given here, and the first error can name the recipient.
          throw new Error(`The email could not be sent (${code})`)
        }
      })
      // A kind that is added while this waits is started by `handleJob`.
      queue = newQueue
      await Promise.all([...jobHandlers.keys()].map((kind) => workOn(kind, newQueue)))
    },
    disconnect: async () => {
      queue = undefined
      await lastPass
    },
    dispatch: () => afterLastPass(pass),
    dispatchSoon: () => {
      // The pass that is waiting will find what this call is about.
      if (passIsWaiting) return
      passIsWaiting = true
      setImmediate(() => {
        afterLastPass(() => {
          passIsWaiting = false
          return pass()
        }).catch((error: unknown) => log.error({ code: errorCode(error) }, 'A pass of the outbox failed'))
      })
    },
  }
}
