import { TIME_ZONES, todayIn } from '@reimbear/core'
import { and, eq, gte, sql } from 'drizzle-orm'
import { readingUse } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { notice } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { notify } from '../notices/notify.ts'
import type { CompanySettings } from '../settings/starter.ts'
import { administratorsOf } from './service.ts'

type Company = Pick<CompanySettings, 'companyId' | 'country'>
type Percent = 80 | 100

/** Since when a use belongs to this day or this month, in the country of the company. */
function startOf(period: 'day' | 'month', { country }: Company) {
  const zone = TIME_ZONES[country]
  return sql`date_trunc(${period}, now() at time zone ${zone}) at time zone ${zone}`
}

/**
 * The tokens that the readings of this month took. One that is not over counts for what it reserved, and so does one
 * whose worker died or whose last request got no answer: nobody knows what the provider billed for it. The requests
 * before that got no answer count for what they reserved too.
 */
export async function tokensThisMonth(tx: Tx, company: Company): Promise<number> {
  const { inputTokens, outputTokens, reservedTokens, unansweredTokens } = readingUse
  const [sum] = await tx
    .select({
      tokens:
        sql`coalesce(sum(coalesce(${inputTokens} + ${outputTokens}, ${reservedTokens}) + ${unansweredTokens}), 0)`.mapWith(
          Number,
        ),
    })
    .from(readingUse)
    .where(and(eq(readingUse.companyId, company.companyId), gte(readingUse.at, startOf('month', company))))
  return sum?.tokens ?? 0
}

/** How many receipts of a person were sent to be read today, those included that could not be. */
export async function readingsToday(tx: Tx, company: Company, personId: string): Promise<number> {
  return tx.$count(
    readingUse,
    and(
      eq(readingUse.companyId, company.companyId),
      eq(readingUse.personId, personId),
      gte(readingUse.at, startOf('day', company)),
    ),
  )
}

/**
 * Tells the administrators that so much of the budget of the month is used up. They are told each once in a month, and
 * again when the budget was changed. Call it under the lock on the settings of reading, which is what makes it once.
 */
export async function tellBudget(tx: Tx, deps: Deps, company: Company, limit: number, percent: Percent): Promise<void> {
  const { companyId, country } = company
  const about = { month: todayIn(country, new Date()).slice(0, 7), limit: String(limit) }
  const told = await tx.$count(
    notice,
    and(
      eq(notice.companyId, companyId),
      eq(notice.kind, 'reading-budget'),
      sql`${notice.data} @> ${JSON.stringify(about)}::jsonb`,
      sql`(${notice.data} ->> 'percent')::integer >= ${percent}`,
    ),
  )
  if (told > 0) return
  await notify(tx, deps, {
    companyId,
    kind: 'reading-budget',
    to: await administratorsOf(tx, companyId),
    actorId: null,
    data: { ...about, percent: String(percent) },
  })
}

/** The part of the budget that is used up and that the administrators are told about, if there is one. */
export function reachedPart(tokens: number, limit: number): Percent | null {
  if (tokens >= limit) return 100
  return tokens >= limit * 0.8 ? 80 : null
}
