import { createHmac, timingSafeEqual } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm'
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

/** How many events `verifyLog` reads at once. At least 2: each read after the first repeats one event. */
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
  const { companyId, seq, occurredAt, actorId, action, targetId, data } = event
  // The canonical JSON of these members and of `v: 1`, whose names are in order already. An id, a time and a whole number
  // hold nothing to escape. A check of the log does this for every event that there ever was.
  const body =
    `{"action":${canonicalJson(action)},"actorId":${actorId === null ? null : `"${actorId}"`},` +
    `"companyId":"${companyId}","data":${canonicalJson(data)},"occurredAt":"${occurredAt.toISOString()}",` +
    `"seq":${seq},"targetId":${canonicalJson(targetId)},"v":1}`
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

/**
 * The company that `withCompany` set for the transaction, in the form PostgreSQL returns ids. Throws if there is
 * none: row-level security then shows `reimbear_app` no event at all, and a role that is not subject to it sees
 * the events of every company at once.
 */
async function companyOf(tx: Tx): Promise<string> {
  const result = await tx.execute<{ company: string | null }>(
    sql`select current_setting('app.company_id', true) as company`,
  )
  const company = result.rows[0]?.company
  if (!company) throw new Error('verifyLog needs the transaction of a withCompany call: no company is set')
  return canonicalUuid(company, 'The company id')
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
   * Checks the whole log of the company of `tx`, from its first event, and accounts for every stored event of that
   * company: `ok` means that they are exactly the events 1 to n, each one once, unchanged and linked.
   *
   * `brokenAt` is the first sequence number at which the log is not what `recordEvent` wrote. Either that event
   * is missing, changed or not made with this master key, or an event with no place in the chain is stored there:
   * a second event with the number before it, or an event without a number, which comes after all the others. A
   * log whose end was removed is reported as whole: see the known limit of `createAuditLog`.
   *
   * Throws if `tx` has no company, which is the case of every transaction not made by `withCompany`: there is
   * then no log to check, and answering `ok` would pass for a check that was made.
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
 * Known limit: removing the most recent events is not detected, however many of them, up to the whole log. What
 * remains is a shorter chain that is whole, or an empty log, which verifies like the log of a company that has
 * done nothing yet, and nothing in the database says how long it was. Detecting it needs the latest sequence
 * number and hash kept somewhere the database owner cannot write, which does not exist yet. And whoever holds the
 * master key and can write to the database can rewrite the whole log.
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
      // Named here and not left to row-level security, which shows nothing to a transaction without a company and
      // everything to a role that is not subject to it.
      const ofCompany = eq(auditEvent.companyId, await companyOf(tx))
      /** The number that the next event read must have. */
      let next = 1
      /** The hash of the event before it. */
      let prevHash = FIRST_PREV_HASH
      const read = async (from?: number) =>
        await tx
          .select()
          .from(auditEvent)
          // The first read has no lower bound: an event numbered zero or less must not go unseen.
          .where(from === undefined ? ofCompany : and(ofCompany, gte(auditEvent.seq, from)))
          .orderBy(asc(auditEvent.seq))
          .limit(PAGE_SIZE)
      let page = await read()
      for (;;) {
        const last = page.at(-1)
        // The next page is on its way while this one is checked. It starts at the last event of this one, which is then
        // checked again. The table refuses two events with one number, and the owner can lift that: starting after the
        // last event would leave unread a second event with its number.
        const following = last && page.length === PAGE_SIZE ? read(last.seq) : null
        // Its failure is told where it is waited for. Without this, it would end the process if it came before.
        following?.catch(() => {})
        // The query leaves once this function waits, and others get their turn between two pages.
        if (following) await nextTurn()
        for (const event of page) {
          if (event.seq !== next || event.prevHash !== prevHash || !hashMatches(key, prevHash, event)) {
            await following
            return { ok: false, brokenAt: next }
          }
          prevHash = event.hash
          next += 1
        }
        if (!last || !following) break
        next = last.seq
        prevHash = last.prevHash
        page = await following
      }
      // The reads after the first compare numbers, so they never return an event that has none. The table refuses
      // such an event too, and the owner can lift that as well.
      const [unnumbered] = await tx
        .select({ hash: auditEvent.hash })
        .from(auditEvent)
        .where(and(ofCompany, isNull(auditEvent.seq)))
        .limit(1)
      return unnumbered ? { ok: false, brokenAt: next } : { ok: true }
    },
  }
}
