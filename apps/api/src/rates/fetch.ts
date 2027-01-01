import { and, eq, inArray, max, min, sql } from 'drizzle-orm'
import { request } from 'undici'
import type { PeriodicTask } from '../background.ts'
import type { Db } from '../db/client.ts'
import { exchangeRate } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { parseEcb } from './ecb.ts'
import { parseInforEuro, RENAMED } from './inforeuro.ts'
import {
  addDays,
  FIRST_DAY,
  firstOfMonth,
  monthBefore,
  type PublishedRates,
  type Rate,
  RatesUnreadable,
  today,
  wantedDays,
} from './rates.ts'

const ECB = 'https://www.ecb.europa.eu/stats/eurofxref'
const ECB_DAILY = `${ECB}/eurofxref-daily.xml`
const ECB_90_DAYS = `${ECB}/eurofxref-hist-90d.xml`
/** Every day since the first one: 8 MB. */
const ECB_HISTORY = `${ECB}/eurofxref-hist.xml`
const INFOREURO = 'https://ec.europa.eu/budg/inforeuro/api/public/monthly-rates'

const MINUTE_MS = 60_000
/** When something is asked for again: after an answer, even one that cannot be read, and after none. */
const AGAIN_AFTER_MS = 60 * MINUTE_MS
const RETRY_AFTER_MS = 5 * MINUTE_MS

const ANSWER_MAX_BYTES = 20_000_000
const ANSWER_TIMEOUT_MS = 30_000
const ROWS_PER_INSERT = 1_000

export type Answer = { status: number; text: string }

/** Why a source gave nothing. `code` names the source and the reason, for the log. */
class SourceFailed extends Error {
  override readonly name = 'SourceFailed'
  readonly code: string

  constructor(source: Rate['source'], cause: unknown) {
    super('A source of exchange rates gave nothing', { cause })
    this.code = `${source.replaceAll('-', '_')}_${errorCode(cause)}`
  }
}

/** What fetches the exchange rates that were published. Nothing does in a closed network. */
export function fetchTasks(deps: Deps): PeriodicTask[] {
  if (deps.config.rates === 'off') return []
  // A new installation has none: the first expense in another currency can come within a minute.
  return [{ name: 'rates:fetch', everySeconds: 60, atOnce: true, run: ratesFetcher(deps.db, download) }]
}

/**
 * Makes the pass that fetches what is missing. Most passes find nothing to do: the European Central Bank is asked every
 * hour, and the Commission until it has published the month. One that finds a day in `wantedDays` fetches it at once.
 *
 * A file is stored whole or not at all, and a rate that is stored is never replaced. When a source fails, the other one
 * is still asked, and the pass then throws the first failure.
 */
export function ratesFetcher(db: Db, get: (url: string) => Promise<Answer>): () => Promise<void> {
  const notBefore = new Map<string, number>()
  const failing = new Set<string>()

  /** Does one part of the work, unless it was done or tried lately. Returns why it failed, if it did. */
  async function attempt(
    part: string,
    source: Rate['source'],
    work: () => Promise<void>,
  ): Promise<SourceFailed | undefined> {
    if (Date.now() < (notBefore.get(part) ?? 0)) return undefined
    try {
      await work()
      failing.delete(part)
      notBefore.set(part, Date.now() + AGAIN_AFTER_MS)
      return undefined
    } catch (error) {
      failing.add(part)
      notBefore.set(part, Date.now() + (error instanceof RatesUnreadable ? AGAIN_AFTER_MS : RETRY_AFTER_MS))
      return new SourceFailed(source, error)
    }
  }

  async function ecbFile(url: string): Promise<PublishedRates[]> {
    const { status, text } = await get(url)
    if (status !== 200) throw httpError(status)
    const published = parseEcb(text)
    // Such a day would pass for the last one that was published, and hide the real ones from then on.
    if (published.some(({ day }) => day > addDays(today(), 1))) throw new RatesUnreadable('A day is yet to come')
    return published
  }

  /** Stores the last day. After a gap, the days since the last one that is stored come from a longer file. */
  async function refreshEcb(): Promise<void> {
    const daily = await ecbFile(ECB_DAILY)
    const newest = await edgeOfEcb(db, max)
    if (newest !== null && newest >= workdayBefore(daily[0]?.day ?? '')) return store(db, 'ecb', daily)
    const recent = await ecbFile(ECB_90_DAYS)
    const reachesBack = newest === null || newest >= (recent.at(-1)?.day ?? '')
    await store(db, 'ecb', reachesBack ? recent : await ecbFile(ECB_HISTORY))
  }

  async function fetchMonth(month: string): Promise<void> {
    const [year, number] = month.split('-').map(Number)
    const { status, text } = await get(`${INFOREURO}?year=${year}&month=${number}`)
    if (status === 500 && saysNotPublished(text)) {
      // Until the current month is published, the one before it goes on.
      const before = monthBefore(month)
      if (month === firstOfMonth(today()) && (await missingMonths(db, [before])).length > 0) await fetchMonth(before)
      return
    }
    if (status !== 200) throw httpError(status)
    await store(db, 'ec-monthly', parseInforEuro(text, month.slice(0, 7)))
  }

  let isNamed = false
  return async () => {
    if (!isNamed) await nameStored(db)
    isNamed = true

    const wanted = [...wantedDays]
    const failures = [await attempt('ecb', 'ecb', refreshEcb)]

    const oldest = wanted.length > 0 ? await edgeOfEcb(db, min) : null
    if (oldest !== null && oldest > FIRST_DAY && wanted.some((day) => day < oldest)) {
      failures.push(await attempt('history', 'ecb', async () => store(db, 'ecb', await ecbFile(ECB_HISTORY))))
    }

    for (const month of await missingMonths(db, [today(), ...wanted])) {
      const failure = await attempt(month, 'ec-monthly', () => fetchMonth(month))
      failures.push(failure)
      // One month that cannot be read says nothing about the others. A source that is down would fail for each.
      if (failure && !(failure.cause instanceof RatesUnreadable)) break
    }

    if (failing.size === 0) for (const day of wanted) wantedDays.delete(day)
    const first = failures.find((failure) => failure !== undefined)
    if (first) throw first
  }
}

/** The first or the last day that is stored of the European Central Bank. */
async function edgeOfEcb(db: Db, edge: typeof min | typeof max): Promise<string | null> {
  const [row] = await db
    .select({ day: edge(exchangeRate.day) })
    .from(exchangeRate)
    .where(eq(exchangeRate.source, 'ecb'))
  return row?.day ?? null
}

/** The months of these days that are not stored, from the last. */
async function missingMonths(db: Db, days: readonly string[]): Promise<string[]> {
  const months = [...new Set(days.map(firstOfMonth))]
  const rows = await db
    .selectDistinct({ month: exchangeRate.day })
    .from(exchangeRate)
    .where(and(eq(exchangeRate.source, 'ec-monthly'), inArray(exchangeRate.day, months)))
  const stored = new Set(rows.map((row) => row.month))
  return months
    .filter((month) => !stored.has(month))
    .sort()
    .reverse()
}

async function store(db: Db, source: Rate['source'], published: readonly PublishedRates[]): Promise<void> {
  const rows = published.flatMap(({ day, rates }) => rates.map((rate) => ({ source, day, ...rate })))
  await db.transaction(async (tx) => {
    for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
      const some = rows.slice(start, start + ROWS_PER_INSERT)
      await tx.insert(exchangeRate).values(some).onConflictDoNothing()
    }
  })
}

/**
 * Gives the months that version 1.0 stored their rates under the code of ISO 4217 too. A month that is stored is never
 * fetched again, so a currency with another name in the file would have no rate for the past.
 */
async function nameStored(db: Db): Promise<void> {
  for (const [name, currency] of Object.entries(RENAMED)) {
    await db.execute(sql`
      insert into ref.exchange_rate (source, day, currency, per_euro, fetched_at)
      select source, day, ${currency}, per_euro, fetched_at
      from ref.exchange_rate where source = 'ec-monthly' and currency = ${name}
      on conflict do nothing`)
  }
}

/** The last day from Monday to Friday before a day. */
function workdayBefore(day: string): string {
  const before = addDays(day, -1)
  const weekday = new Date(`${before}T00:00:00Z`).getUTCDay()
  return addDays(before, weekday === 0 ? -2 : weekday === 6 ? -1 : 0)
}

/** What the Commission answers for a month whose rates it has not published, with the status of a server error. */
function saysNotPublished(text: string): boolean {
  try {
    return String((JSON.parse(text) as { message?: unknown } | null)?.message).startsWith('No rates published')
  } catch {
    return false
  }
}

function httpError(status: number): Error {
  return Object.assign(new Error('The source answered with an error'), { code: `HTTP_${status}` })
}

/**
 * Downloads a text, whatever its status. The request holds the address and nothing else: no name of this program, no
 * cookie. A redirect is not followed. An answer that is too long or too slow is given up.
 */
export async function download(url: string, options: { timeoutMs?: number } = {}): Promise<Answer> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? ANSWER_TIMEOUT_MS)
  const { statusCode, body } = await request(url, { signal, reset: true })
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    length += chunk.byteLength
    // Leaving the loop closes the connection.
    if (length > ANSWER_MAX_BYTES) throw Object.assign(new Error('The answer is too long'), { code: 'ANSWER_TOO_LONG' })
    chunks.push(chunk)
  }
  return { status: statusCode, text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) }
}
