/** Where a report stands. An expense has no state of its own: it follows its report. */
export type ReportState = 'draft' | 'submitted' | 'approved' | 'reviewed' | 'exported' | 'reimbursed'

/** What someone does to a report to change its state. */
export type ReportAction =
  'submit' | 'withdraw' | 'approve' | 'refuse' | 'ask-correction' | 'return' | 'review' | 'export' | 'reimburse'

/** What may happen to a report, and where it leads. What is not written here is refused. */
const TRANSITIONS: Readonly<Record<ReportState, Readonly<Partial<Record<ReportAction, ReportState>>>>> = {
  draft: { submit: 'submitted' },
  submitted: { withdraw: 'draft', approve: 'approved', refuse: 'draft', 'ask-correction': 'draft' },
  approved: { return: 'draft', review: 'reviewed' },
  reviewed: { export: 'exported' },
  exported: { reimburse: 'reimbursed' },
  reimbursed: {},
}

/** Every change of state that an action can make, each once. A second approval changes the level, not the state. */
export const STATE_PAIRS: readonly (readonly [ReportState, ReportState])[] = (
  Object.keys(TRANSITIONS) as ReportState[]
).flatMap((from) => [...new Set(Object.values(TRANSITIONS[from]))].map((to) => [from, to] as const))

/**
 * Where an action leads a report, or null when it is not allowed there. `level` is the approval that the report waits
 * for, or the last one it had. Who may act, and what a report needs to be submitted or reviewed, is checked elsewhere.
 */
export function nextState(
  from: ReportState,
  action: ReportAction,
  at: { level: 1 | 2; needsSecond: boolean },
): { state: ReportState; level: 1 | 2; newRound: boolean } | null {
  const state = TRANSITIONS[from][action]
  if (state === undefined) return null
  // A report at level 2 was approved once, and its owner can withdraw it only while nobody has decided.
  if (action === 'withdraw' && at.level === 2) return null
  if (action === 'approve' && at.level === 1 && at.needsSecond) return { state: from, level: 2, newRound: false }

  const newRound = state === 'draft'
  return { state, level: newRound || action === 'submit' ? 1 : at.level, newRound }
}
