import { createHmac, timingSafeEqual } from 'node:crypto'
import { asc, desc, eq, gt, sql } from 'drizzle-orm'
import { deriveKey } from '../crypto/secrets.ts'
import type { Tx } from '../db/client.ts'
import { auditEvent } from '../db/schema.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { canonicalJson } from './canonical-json.ts'

export type AuditEvent = {
  companyId: string
  /** The person who did it, or null when the system did. */
  actorId: string | null
  action: string
  targetId?: string
  /** Details, as JSON: strings, finite numbers, booleans, null, arrays and plain objects. Dates go in as text. */
  data?: Record<string, unknown>
}

export type LogCheck = { ok: true } | { ok: false; brokenAt: number }

/** What the first event of a company has in place of the hash of the event before it. */
const FIRST_PREV_HASH = '0'.repeat(64)

/** How many events `verifyLog` reads at once. */
const PAGE_SIZE = 1000

/** The part of a stored event that its hash covers, next to the hash of the event before it. */
type HashedFields = Pick<
  typeof auditEvent.$inferSelect,
  'companyId' | 'seq' | 'occurredAt' | 'actorId' | 'action' | 'targetId' | 'data'
>

/**
 * `HMAC-SHA256(key, prevHash + "\n" + canonical JSON of the event)`, in hexadecimal. The company and the sequence
 * number are part of what is hashed, so an event moved to another place or another company no longer matches.
 * The format is fixed: every stored hash depends on it.
 */
function hashEvent(key: Buffer, prevHash: string, event: HashedFields): string {
  const body = canonicalJson({
    v: 1,
    companyId: event.companyId,
    seq: event.seq,
    occurredAt: event.occurredAt.toISOString(),
    actorId: event.actorId,
    action: event.action,
    targetId: event.targetId,
    data: event.data,
  })
  return createHmac('sha256', key).update(`${prevHash}\n${body}`, 'utf8').digest('hex')
}

function hashMatches(key: Buffer, prevHash: string, event: typeof auditEvent.$inferSelect): boolean {
  let expected: Buffer
  try {
    expected = Buffer.from(hashEvent(key, prevHash, event))
  } catch {
    // The row holds something that `recordEvent` never writes, such as a number too large for JavaScript.
    return false
  }
  const stored = Buffer.from(event.hash)
  return stored.length === expected.length && timingSafeEqual(stored, expected)
}

export type AuditLog = {
  /**
   * Adds an event to the log of the company of `tx`, as part of that transaction: the event is kept only if the
   * change it describes is.
   *
   * From this call to the end of the transaction, other transactions that record an event for the same company
   * wait. Call it late in the transaction. The wait is what gives each event the next number and the hash of the
   * one before it, and it relies on the isolation level READ COMMITTED, where the read of the last event sees what
   * the transaction before this one committed. Under a stricter level, concurrent events fail on the primary key.
   *
   * Throws, before anything is written, if an id is not a UUID or if the event holds something that JSON cannot
   * store exactly (see `canonicalJson`): such an event could never be verified.
   */
  recordEvent(tx: Tx, event: AuditEvent): Promise<void>
  /**
   * Checks the whole log of the company of `tx`, from its first event. `brokenAt` is the sequence number of the
   * first event that is missing, changed, or not made with this master key. A log whose end was removed is
   * reported as whole: see the known limit of `createAuditLog`.
   */
  verifyLog(tx: Tx): Promise<LogCheck>
}

/**
 * The activity log of each company: who did what, in order. Events can only be added, and each one carries a hash
 * of itself and of the event before it, so the log is a chain in which a change shows.
 *
 * - `reimbear_app` may read and add events. The database refuses it any update or removal.
 * - The hashes are keyed with a key derived from the master key, which is not in the database or its backups.
 *   Someone who can write to the database but does not hold the master key cannot change an event, remove one
 *   from the middle, add one or move one, and then repair the chain: `verifyLog` reports the first event that
 *   no longer fits.
 *
 * Known limit: removing the most recent events is not detected. What remains is a shorter chain that is whole, and
 * nothing in the database says how long it was. Detecting it needs the latest sequence number and hash kept
 * somewhere the database owner cannot write, which does not exist yet. And whoever holds the master key and can
 * write to the database can rewrite the whole log.
 */
export function createAuditLog(masterKey: Buffer): AuditLog {
  const key = deriveKey(masterKey, 'audit-log')

  return {
    async recordEvent(tx, event) {
      const companyId = canonicalUuid(event.companyId, 'The company id')
      const actorId = event.actorId === null ? null : canonicalUuid(event.actorId, 'The actor id')
      // Stored from the very text that is hashed, so what is read back hashes the same.
      const data = JSON.parse(canonicalJson(event.data ?? {})) as Record<string, unknown>
      // Two companies whose ids hash to the same number wait for each other, and nothing else.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`reimbear.audit:${companyId}`}, 0))`)
      const [last] = await tx
        .select({ seq: auditEvent.seq, hash: auditEvent.hash })
        .from(auditEvent)
        .where(eq(auditEvent.companyId, companyId))
        .orderBy(desc(auditEvent.seq))
        .limit(1)
      const prevHash = last?.hash ?? FIRST_PREV_HASH
      const fields: HashedFields = {
        companyId,
        seq: (last?.seq ?? 0) + 1,
        // The time has milliseconds here and in the column, so it is read back exactly as it is hashed.
        occurredAt: new Date(),
        actorId,
        action: event.action,
        targetId: event.targetId ?? null,
        data,
      }
      await tx.insert(auditEvent).values({ ...fields, prevHash, hash: hashEvent(key, prevHash, fields) })
    },

    async verifyLog(tx) {
      let prevHash = FIRST_PREV_HASH
      let verified = 0
      for (;;) {
        const page = await tx
          .select()
          .from(auditEvent)
          // The first read has no lower bound: an event numbered zero or less must not go unseen.
          .where(verified > 0 ? gt(auditEvent.seq, verified) : undefined)
          .orderBy(asc(auditEvent.seq))
          .limit(PAGE_SIZE)
        for (const event of page) {
          const expected = verified + 1
          if (event.seq !== expected || event.prevHash !== prevHash || !hashMatches(key, prevHash, event)) {
            return { ok: false, brokenAt: expected }
          }
          prevHash = event.hash
          verified = expected
        }
        if (page.length < PAGE_SIZE) return { ok: true }
      }
    },
  }
}
