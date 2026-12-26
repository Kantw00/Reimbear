import { createHmac } from 'node:crypto'
import { isIPv6 } from 'node:net'
import { sql } from 'drizzle-orm'
import { deriveKey } from '../crypto/secrets.ts'
import type { Db } from '../db/client.ts'

/** At most `max` attempts in `windowSeconds`, counted from the first one. `name` keeps rules apart. */
export type RateLimitRule = { name: string; max: number; windowSeconds: number }

/** Counts attempts for a subject, such as an address or what `clientSubject` returns. */
export type RateLimiter = {
  /**
   * Counts one attempt. `retryAfter` is the number of seconds until the window ends. `window` is the start of that
   * window, exactly as the database holds it: keep it for `refund`, and read nothing from it.
   */
  hit(rule: RateLimitRule, subject: string): Promise<{ allowed: boolean; retryAfter: number; window: string }>
  /** Takes back one attempt that should not count, if the window that `hit` counted it in has not been replaced. */
  refund(rule: RateLimitRule, subject: string, window: string): Promise<void>
}

/**
 * Counts attempts in the database, so that every server counts together and a restart forgets nothing. The table holds
 * a keyed hash of the rule and the subject: without the master key, nobody can tell whose attempts a row counts.
 *
 * Each call is one statement on a connection of its own. Call it outside every scope, or an attempt would be forgotten
 * when the request that made it is rolled back.
 */
export function createRateLimiter(authDb: Db, masterKey: Buffer): RateLimiter {
  const key = deriveKey(masterKey, 'rate-limit')
  const keyOf = (rule: RateLimitRule, subject: string) =>
    createHmac('sha256', key).update(`${rule.name}|${subject}`, 'utf8').digest('hex')

  return {
    async hit(rule, subject) {
      const length = sql`make_interval(secs => ${rule.windowSeconds})`
      // A window that starts in the future was opened by a clock that ran ahead and was then corrected. That is judged
      // by the time at this very moment: `now()` is when the attempt began, and an attempt that waited for another one
      // began before the window that the other one opened.
      const result = await authDb.execute<{ count: number; retry_after: number; window: string }>(sql`
        insert into auth.rate_limit as stored (key, window_start, count) values (${keyOf(rule, subject)}, now(), 1)
        on conflict (key) do update set (window_start, count) = (
          select case when is_over then now() else stored.window_start end,
            case when is_over then 1 else stored.count + 1 end
          from (select stored.window_start + ${length} <= now() or stored.window_start > clock_timestamp() as is_over)
        )
        returning count, ceil(extract(epoch from window_start + ${length} - now()))::int as retry_after,
          window_start::text as window`)
      const row = result.rows[0]
      if (!row) throw new Error('The attempt could not be counted')
      // The window of an attempt that waited may end slightly more than its length after this attempt began.
      const retryAfter = Math.min(row.retry_after, rule.windowSeconds)
      return { allowed: row.count <= rule.max, retryAfter, window: row.window }
    },

    async refund(rule, subject, window) {
      await authDb.execute(sql`
        update auth.rate_limit set count = greatest(count - 1, 0)
        where key = ${keyOf(rule, subject)} and window_start = ${window}::timestamptz`)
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
