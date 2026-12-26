import type { Expense, ReportHead } from './reviewData.ts'

/** Why the page did not even ask for the end of a review: some expenses of the report were not on the screen yet. */
export const NOT_ALL_SEEN = 'NOT_ALL_SEEN'

type Known = { version: number; ids: Set<string> }

/**
 * Which expenses of each report were on the screen, and in which version of the report. A review is ended with that
 * version, so that the server refuses it when there is something that the accountant did not see.
 */
export function createSeen() {
  const reports = new Map<string, Known>()
  return {
    /** The lines of a page are on the screen. In a newer version, what was seen before may be different now. */
    show(expenses: readonly Expense[]): void {
      for (const { id, report } of expenses) {
        const known = reports.get(report.id)
        if (known === undefined || known.version < report.version) {
          reports.set(report.id, { version: report.version, ids: new Set([id]) })
        } else if (known.version === report.version) known.ids.add(id)
      }
    },
    /**
     * Takes over the version that a correction of one's own gave the report. `from` is the version of the expense
     * before it. Gives false, and keeps the version that was seen, when someone else changed the report as well: the
     * answer counts that change, but shows nothing of it.
     */
    follow({ version, report }: Expense, from: number): boolean {
      const known = reports.get(report.id)
      if (known === undefined || report.version > known.version + (version - from)) return false
      known.version = Math.max(known.version, report.version)
      return true
    },
    versionOf: ({ id, version }: ReportHead): number => reports.get(id)?.version ?? version,
    /** Whether all the expenses of a report were on the screen as they are in its version. */
    isWhole: ({ id, expenses }: ReportHead): boolean => (reports.get(id)?.ids.size ?? 0) >= expenses,
  }
}

export type Seen = ReturnType<typeof createSeen>
