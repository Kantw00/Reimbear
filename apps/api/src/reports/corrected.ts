import { isDeepStrictEqual } from 'node:util'
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { expense, expenseChange, type ReportRow } from '../db/expense-schema.ts'

/** What the owner of an expense is shown of its lines, one for each rate: the accounts are a matter of accounting. */
type Line = { vatRate: number; gross: number; vat: number }
type Values = { categoryId: string | null; projectId: string | null; lines: Line[] }

/** What accounting made of a value, and who did it last. */
type Corrected<Value> = { from: Value; to: Value; actorId: string; at: Date }
export type Corrections = { [Field in keyof Values]?: Corrected<Values[Field]> }

type Change = Pick<typeof expenseChange.$inferSelect, 'expenseId' | 'round' | 'actorId' | 'at'> & {
  before: Values
  after: Values
}

const FIELDS = ['categoryId', 'projectId', 'lines'] as const

/** What accounting changed of these expenses, by the id of the expense, and that still holds. */
export async function correctionsOf(
  tx: Tx,
  companyId: string,
  expenses: readonly { row: Pick<typeof expense.$inferSelect, 'id' | 'categoryId' | 'projectId'>; lines: Line[] }[],
): Promise<Map<string, Corrections>> {
  if (expenses.length === 0) return new Map()
  const ids = expenses.map(({ row }) => row.id)
  const changes = await tx
    .select()
    .from(expenseChange)
    .where(and(eq(expenseChange.companyId, companyId), inArray(expenseChange.expenseId, ids)))
    .orderBy(asc(expenseChange.at), asc(expenseChange.id))
  const changesOf = Map.groupBy(changes.flatMap(readable), ({ expenseId }) => expenseId)
  return new Map(
    expenses.flatMap(({ row, lines }) => {
      const found = netOf(changesOf.get(row.id) ?? [])
      const now: Values = { categoryId: row.categoryId, projectId: row.projectId, lines: byRate(lines) }
      // Its owner may have changed it since, in a report that came back.
      const kept = Object.entries(found).filter(([field, { to }]) => isDeepStrictEqual(to, now[field as keyof Values]))
      return kept.length === 0 ? [] : [[row.id, Object.fromEntries(kept) as Corrections]]
    }),
  )
}

/** Whether somebody else than its owner changed, in this round, something of the report that its owner can see. */
export async function isCorrected(tx: Tx, { companyId, id, round, ownerId }: ReportRow): Promise<boolean> {
  const changes = await tx
    .select({ change: expenseChange })
    .from(expenseChange)
    .innerJoin(expense, and(eq(expense.companyId, expenseChange.companyId), eq(expense.id, expenseChange.expenseId)))
    .where(
      and(
        eq(expenseChange.companyId, companyId),
        eq(expense.reportId, id),
        eq(expenseChange.round, round),
        ne(expenseChange.actorId, ownerId),
      ),
    )
    .orderBy(asc(expenseChange.at), asc(expenseChange.id))
  const byExpense = Map.groupBy(
    changes.flatMap(({ change }) => readable(change)),
    ({ expenseId }) => expenseId,
  )
  return [...byExpense.values()].some((list) => Object.keys(netOf(list)).length > 0)
}

/** What the review wrote. After an erasure nothing of it is left. */
function readable({ before, after, ...change }: typeof expenseChange.$inferSelect): Change[] {
  const [from, to] = [before as Partial<Values>, after as Partial<Values>]
  if (!from.lines || !to.lines) return []
  const shown = ({ categoryId = null, projectId = null, lines = [] }: Partial<Values>): Values => ({
    ...{ categoryId, projectId },
    lines: byRate(lines),
  })
  return [{ ...change, before: shown(from), after: shown(to) }]
}

/** Two lines of one rate are only there for two accounts. */
function byRate(lines: readonly Line[]): Line[] {
  const rates = [...Map.groupBy(lines, ({ vatRate }) => vatRate)].sort(([one], [other]) => one - other)
  const sum = (list: readonly Line[], of: 'gross' | 'vat') => list.reduce((total, line) => total + line[of], 0)
  return rates.map(([vatRate, list]) => ({ vatRate, gross: sum(list, 'gross'), vat: sum(list, 'vat') }))
}

/** What the changes of an expense come to, from the oldest: for each value, those of the last round that changed it. */
function netOf(changes: readonly Change[]): Corrections {
  const rounds = [...Map.groupBy(changes, ({ round }) => round).values()].reverse()
  const found = FIELDS.flatMap((field) => {
    for (const list of rounds) {
      const [first, last] = [list[0], list.at(-1)]
      // A value that was put back was not changed.
      if (!first || !last || isDeepStrictEqual(first.before[field], last.after[field])) continue
      const by = list.findLast(({ before, after }) => !isDeepStrictEqual(before[field], after[field])) ?? last
      return [[field, { from: first.before[field], to: last.after[field], actorId: by.actorId, at: by.at }]]
    }
    return []
  })
  return Object.fromEntries(found)
}
