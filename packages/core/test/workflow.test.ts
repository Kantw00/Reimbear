import { describe, expect, test } from 'vitest'
import { nextState, type ReportAction, type ReportState, STATE_PAIRS } from '../src/index.ts'

const STATES: ReportState[] = ['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed']
const ACTIONS: ReportAction[] = [
  'submit',
  'withdraw',
  'approve',
  'refuse',
  'ask-correction',
  'return',
  'review',
  'export',
  'reimburse',
]
const PLACES = [
  { level: 1, needsSecond: false },
  { level: 1, needsSecond: true },
  { level: 2, needsSecond: false },
  { level: 2, needsSecond: true },
] as const

const NEW_DRAFT = 'draft, level 1, new round'

/**
 * What each action does, for the four places above in their order. What is not written here is refused. A report at
 * level 2 was approved at level 1, so it can no longer be withdrawn.
 */
const EXPECTED: Record<string, readonly (string | null)[]> = {
  'draft submit': ['submitted, level 1', 'submitted, level 1', 'submitted, level 1', 'submitted, level 1'],
  'submitted withdraw': [NEW_DRAFT, NEW_DRAFT, null, null],
  'submitted approve': ['approved, level 1', 'submitted, level 2', 'approved, level 2', 'approved, level 2'],
  'submitted refuse': [NEW_DRAFT, NEW_DRAFT, NEW_DRAFT, NEW_DRAFT],
  'submitted ask-correction': [NEW_DRAFT, NEW_DRAFT, NEW_DRAFT, NEW_DRAFT],
  'approved return': [NEW_DRAFT, NEW_DRAFT, NEW_DRAFT, NEW_DRAFT],
  'approved review': ['reviewed, level 1', 'reviewed, level 1', 'reviewed, level 2', 'reviewed, level 2'],
  'reviewed export': ['exported, level 1', 'exported, level 1', 'exported, level 2', 'exported, level 2'],
  'exported reimburse': ['reimbursed, level 1', 'reimbursed, level 1', 'reimbursed, level 2', 'reimbursed, level 2'],
}

const written = (next: ReturnType<typeof nextState>) =>
  next && `${next.state}, level ${next.level}${next.newRound ? ', new round' : ''}`

describe.each(STATES)('a report in %s', (from) => {
  test.each(ACTIONS)('%s', (action) => {
    const answers = PLACES.map((at) => written(nextState(from, action, at)))
    expect(answers).toEqual(EXPECTED[`${from} ${action}`] ?? [null, null, null, null])
  })
})

test('the changes of state are those of the table, each once', () => {
  expect(STATE_PAIRS.map(([from, to]) => `${from} > ${to}`).sort()).toEqual([
    'approved > draft',
    'approved > reviewed',
    'draft > submitted',
    'exported > reimbursed',
    'reviewed > exported',
    'submitted > approved',
    'submitted > draft',
  ])
})
