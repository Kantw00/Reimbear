import { createHmac } from 'node:crypto'
import { isIPv6 } from 'node:net'
import { sql } from 'drizzle-orm'
import { deriveKey } from '../crypto/secrets.ts'
import type { Db } from '../db/client.ts'
import { createLine } from './line.ts'

/** At most `max` attempts in `windowSeconds`, counted from the first one. `name` keeps rules apart. */
export type RateLimitRule = { name: string; max: number; windowSeconds: number }

/**
 * How many requests one client makes in a window where only failures are limited. An office is many people behind one
 * address, who are all right.
 */
export const ATTEMPTS_OF_CLIENT = 200

/** An attempt that a limit refused, and the number of seconds until its window ends. */
type Refused = { allowed: false; retryAfter: number }

/** An attempt that was let through. It ends once, in one of two ways: whatever comes later changes nothing. */
export type Started = {
  allowed: true
  /** Takes the attempt back, because it was right or was never made. */
  refund(): Promise<void>
  /** Says that the attempt failed. True for the failure that is the last one allowed in the window. */
  fail(): Promise<boolean>
}

/** Counts attempts for a subject, such as an address or what `clientSubject` returns. */
export type RateLimiter = {
  /**
   * Counts one attempt, unless the limit refuses it. `retryAfter` is the number of seconds until the window ends.
   * `window` is the start of that window, exactly as the database holds it: keep it for `refund`, and read nothing from
   * it.
   */
  hit(rule: RateLimitRule, subject: string): Promise<{ allowed: boolean; retryAfter: number; window: string }>
  /**
   * Takes back one attempt that `hit` let through and that should not count, if the window that it was counted in has
   * not been replaced.
   */
  refund(rule: RateLimitRule, subject: string, window: string): Promise<void>
  /**
   * Starts an attempt that counts only if it fails. No more are under way at once than may still fail, so guesses that
   * are sent together are limited like those sent one by one. Another attempt waits for its turn, because those before
   * it may be right: only failures refuse it, or a wait that lasts too long.
   */
  attempt(rule: RateLimitRule, subject: string): Promise<Started | Refused>
}

/** Shorter than the minute after which a proxy usually gives up, and long enough for 200 passwords on a small server. */
const LONGEST_WAIT_MS = 30_000

/** How often the first attempt in the line asks again: one of another server may have ended. */
const ASK_AGAIN_MS = 100

/**
 * Counts attempts in the database, so that every server counts together and a restart forgets nothing. The table holds
 * a keyed hash of the rule and the subject: without the master key, nobody can tell whose attempts a row counts.
 *
 * Each call uses a connection of its own, and none while it waits. Call it outside every scope, or an attempt would be
 * forgotten when the request that made it is rolled back.
 */
export function createRateLimiter(
  authDb: Db,
  masterKey: Buffer,
  { longestWaitMs = LONGEST_WAIT_MS }: { longestWaitMs?: number } = {},
): RateLimiter {
  const hashKey = deriveKey(masterKey, 'rate-limit')
  const line = createLine()
  const keyOf = (rule: RateLimitRule, subject: string) =>
    createHmac('sha256', hashKey).update(`${rule.name}|${subject}`, 'utf8').digest('hex')

  /** Counts an attempt if there is room for it. Otherwise `pending` tells how many of those counted may still go. */
  async function take(rule: RateLimitRule, key: string, isPending: boolean) {
    const length = sql`make_interval(secs => ${rule.windowSeconds})`
    // The window of an attempt that waited may end slightly more than its length after this attempt began.
    const secondsLeft = sql`least(ceil(extract(epoch from window_start + ${length} - now())), ${rule.windowSeconds})::int`
    // A window that starts in the future was opened by a clock that ran ahead and was then corrected. That is judged
    // by the time at this very moment: `now()` is when the attempt began, and an attempt that waited for another one
    // began before the window that the other one opened.
    const isOver = sql`(stored.window_start + ${length} <= now() or stored.window_start > clock_timestamp())`
    const pending = isPending ? 1 : 0
    for (;;) {
      const taken = await authDb.execute<{ retry_after: number; window: string }>(sql`
        insert into auth.rate_limit as stored (key, window_start, count, pending) values (${key}, now(), 1, ${pending})
        on conflict (key) do update set
          window_start = case when ${isOver} then now() else stored.window_start end,
          count = case when ${isOver} then 1 else stored.count + 1 end,
          pending = case when ${isOver} then 0 else stored.pending end + ${pending}
        where ${isOver} or stored.count < ${rule.max}
        returning ${secondsLeft} as retry_after, window_start::text as window`)
      const [counted] = taken.rows
      if (counted) return { allowed: true, retryAfter: counted.retry_after, window: counted.window, pending: 0 }
      const full = await authDb.execute<{ retry_after: number; window: string; pending: number }>(sql`
        select greatest(${secondsLeft}, 1) as retry_after, window_start::text as window, pending
        from auth.rate_limit as stored where key = ${key} and count >= ${rule.max} and not ${isOver}`)
      const [found] = full.rows
      if (found) return { allowed: false, retryAfter: found.retry_after, window: found.window, pending: found.pending }
      // There is room again since the attempt was refused.
    }
  }

  function started(rule: RateLimitRule, key: string, window: string): Started {
    let isEnded = false
    const end = async (counts: 0 | 1): Promise<number | undefined> => {
      if (isEnded) return undefined
      isEnded = true
      const ended = await authDb.execute<{ failures: number }>(sql`
        update auth.rate_limit set count = count - ${1 - counts}, pending = pending - 1
        where key = ${key} and window_start = ${window}::timestamptz
        returning count - pending as failures`)
      line.nudge(key)
      return ended.rows[0]?.failures
    }
    return {
      allowed: true,
      refund: async () => void (await end(0)),
      fail: async () => (await end(1)) === rule.max,
    }
  }

  return {
    async hit(rule, subject) {
      const { allowed, retryAfter, window } = await take(rule, keyOf(rule, subject), false)
      return { allowed, retryAfter, window }
    },

    async refund(rule, subject, window) {
      await authDb.execute(sql`
        update auth.rate_limit set count = greatest(count - 1, 0)
        where key = ${keyOf(rule, subject)} and window_start = ${window}::timestamptz`)
    },

    attempt(rule, subject) {
      const key = keyOf(rule, subject)
      const waitsUntil = performance.now() + longestWaitMs
      return line.inTurn(key, async () => {
        for (;;) {
          const { allowed, retryAfter, window, pending } = await take(rule, key, true)
          if (allowed) return started(rule, key, window)
          if (pending === 0 || performance.now() >= waitsUntil) return { allowed, retryAfter }
          await line.pause(key, ASK_AGAIN_MS)
        }
      })
    },
  }
}

/**
 * Whom the attempts from an IP address are counted against. An IPv4 address counts for itself, also in the form
 * `::ffff:a.b.c.d` that Node reports on a listener open to both versions. An IPv6 address counts for its first 64
 * bits: that is the smallest network a customer gets, and each has more addresses than any limit could follow.
 */
export function clientSubject(ip: string): string {
  if (!isIPv6(ip)) return ip
  const groups = ipv6Groups(ip)
  const [high = 0, low = 0] = groups.slice(6)
  const isMapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff
  if (isMapped) return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
  const network = groups.slice(0, 4).map((group) => group.toString(16))
  return `${network.join(':')}::/64`
}

/** The eight 16-bit groups of a valid IPv6 address, without its zone (`%eth0`). */
function ipv6Groups(ip: string): number[] {
  const address = ip.replace(/%.*$/, '').replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => {
    const group = (high: string, low: string) => ((Number(high) << 8) | Number(low)).toString(16)
    return `${group(a, b)}:${group(c, d)}`
  })
  const [start = [], end = []] = address
    .split('::')
    .map((part) => (part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16))))
  return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end]
}
