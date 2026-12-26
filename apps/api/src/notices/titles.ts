import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { type notice, report, reportSubmission } from '../db/expense-schema.ts'
import type { NoticeKind } from './kinds.ts'

type Told = Pick<typeof notice.$inferSelect, 'id' | 'kind' | 'reportId' | 'data' | 'createdAt'>

/** It goes to administrators, who may not read the report. */
const UNTITLED: NoticeKind = 'nobody-can-approve'

/**
 * The titles of the reports that notices are about, by the id of the notice. That of an expense that was sent on its own
 * is its merchant or its trip. The owner is given the title of now, and anyone else the one that was sent when they were
 * told: what the owner changes in a draft is nobody else's.
 */
export async function titlesOf(
  tx: Tx,
  { companyId, userId }: { companyId: string; userId: string },
  notices: readonly Told[],
): Promise<Map<string, string>> {
  const titled = notices.filter(({ kind }) => kind !== UNTITLED)
  const ids = [...new Set(titled.flatMap(({ reportId }) => reportId ?? []))]
  const reports = ids.length === 0 ? [] : await ownersOf(tx, companyId, ids)
  const own = new Map(reports.filter(({ ownerId }) => ownerId === userId).map(({ id, title }) => [id, title]))
  const others = reports.filter(({ ownerId }) => ownerId !== userId).map(({ id }) => id)
  const sent = Map.groupBy(others.length === 0 ? [] : await sentTitles(tx, companyId, others), ({ id }) => id)

  const titles = new Map<string, string>()
  for (const { id, reportId, data, createdAt } of titled) {
    const { numbers } = data as { numbers?: string }
    const title =
      reportId === null
        ? numbers && (await titlesOfNumbers(tx, companyId, numbers))
        : (own.get(reportId) ?? sent.get(reportId)?.find(({ at }) => at <= createdAt)?.title)
    if (title) titles.set(id, title)
  }
  return titles
}

function ownersOf(tx: Tx, companyId: string, ids: readonly string[]) {
  return tx
    .select({ id: report.id, ownerId: report.ownerId, title: report.title })
    .from(report)
    .where(and(eq(report.companyId, companyId), inArray(report.id, [...ids])))
}

/** The title of each round, from the latest. */
function sentTitles(tx: Tx, companyId: string, ids: readonly string[]) {
  return tx
    .select({
      id: reportSubmission.reportId,
      at: reportSubmission.at,
      title: sql<string | null>`${reportSubmission.content} ->> 'title'`,
    })
    .from(reportSubmission)
    .where(and(eq(reportSubmission.companyId, companyId), inArray(reportSubmission.reportId, [...ids])))
    .orderBy(desc(reportSubmission.round))
}

/**
 * The titles of the reports of one payment, from the numbers that its notice holds, which can end with a sign that there
 * are more. A reversal is left out: it has the title of what it takes back.
 */
export async function titlesOfNumbers(tx: Tx, companyId: string, numbers: string): Promise<string> {
  const named = [...numbers.matchAll(/\d+/g)].map(([number]) => Number(number))
  const rows = await tx
    .select({ title: report.title })
    .from(report)
    .where(and(eq(report.companyId, companyId), inArray(report.number, named), isNull(report.reversesId)))
    .orderBy(asc(report.number))
  return rows.map(({ title }) => title).join(', ') + (/\d$/.test(numbers) ? '' : ', …')
}
