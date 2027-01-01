import { report, reportStep, ruleFinding } from '../db/expense-schema.ts'
import { expense } from '../expenses/schemas.ts'
import { uuid } from '../id-schema.ts'
import { comparedByPolicy, ruleOfPolicy } from '../policy/answer-schemas.ts'
import { answer, closed, comparedRate, flag, level, listOf, nullable, text } from '../settings/schemas.ts'
import { REPORT_ACTIONS } from './read.ts'
import { RETURNS } from './whereabouts.ts'

// The JSON schemas of the routes of reports.

const whole = { type: 'integer' } as const
const time = { type: 'string', format: 'date-time' } as const
export const version = { type: 'integer', minimum: 1 } as const
const state = { type: 'string', enum: report.state.enumValues }
const findingKind = { type: 'string', enum: ruleFinding.kind.enumValues }
const title = { type: 'string', minLength: 1, maxLength: 200 } as const
/** More than a report holds is refused by its own code. */
const expenseIds = listOf(uuid)
const person = answer({ userId: text, name: text })

export const explanations = {
  ...listOf(
    closed({ expenseId: uuid, kind: findingKind, text: { type: 'string', minLength: 1, maxLength: 500 } }, [
      'expenseId',
      'kind',
      'text',
    ]),
  ),
  description: 'What the person says of what was found, by expense and kind',
}

export const listQuery = closed({
  state,
  details: { type: 'boolean', description: 'Whether it is said who has each report, and how one came back' },
  before: { type: 'string', maxLength: 200 },
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
})
export const newReport = closed({ id: uuid, title, expenseIds }, ['id', 'title', 'expenseIds'])
export const reportChanges = closed({ version, title, add: expenseIds, remove: expenseIds }, ['version'])
export const submission = closed({ version, explanations }, ['version', 'explanations'])
export const withdrawal = closed({ version }, ['version'])
export const newComment = closed(
  {
    id: { ...uuid, description: 'Made by the caller, so that a comment that is sent again is written once' },
    body: { type: 'string', minLength: 1, maxLength: 2000 },
    expenseId: uuid,
  },
  ['body'],
)

const rule = {
  ...nullable(
    answer(
      { kind: text },
      {
        category: { ...nullable(text), description: 'Null for a rule of the policy that is for no category' },
        ...{ max: whole, above: whole, currency: text, days: whole },
        ...ruleOfPolicy,
      },
    ),
  ),
  description: 'The rule as it was when the report was sent. Null for a flag',
}
const foundParts = {
  kind: findingKind,
  level,
  rule,
  otherExpenseId: { ...nullable(text), description: 'Of a duplicate. Null when someone else has the other expense' },
  explanation: nullable(text),
}
const maybeFound = {
  detail: {
    ...answer(
      { fields: listOf(answer({ field: text, read: nullable(text), sent: text })) },
      { official: comparedRate, policy: comparedByPolicy },
    ),
    description:
      'For the flags of a reading: each field that the person changed or typed, what was read and what was sent. For ' +
      'the policy: no field, and what was compared',
  },
}
export const blocking = listOf(answer({ expenseId: text, ...foundParts }, maybeFound))

const amount = (description: string) => ({ ...whole, description })
const comment = answer({ id: text, by: person, body: text, expenseId: nullable(text), createdAt: time })
export const addedComment = comment
export const rateLimited = answer({ code: { type: 'string', enum: ['RATE_LIMITED'] }, retryAfter: whole })

const correctedValue = (value: object) => answer({ from: value, to: value, by: person, at: time })
const correctedLines = listOf(answer({ vatRate: whole, gross: whole, vat: whole }))
/** What accounting changed: `categoryId`, `projectId` or `lines`, each only when it was. */
const corrected = {
  ...answer(
    {},
    {
      categoryId: correctedValue(nullable(text)),
      projectId: correctedValue(nullable(text)),
      lines: correctedValue(correctedLines),
    },
  ),
  description: 'What accounting changed of what was sent, if it did, with who changed it last',
}

const summary = {
  id: text,
  number: whole,
  title: text,
  single: {
    ...flag,
    description: 'Whether it is one expense that was sent on its own, which no screen calls a report',
  },
  state,
  version: whole,
  currency: text,
  total: amount('In the currency of the company. Of a draft, what its expenses come to so far'),
  reversesId: { ...nullable(text), description: 'The report that this one takes back' },
  createdAt: time,
  submittedAt: nullable(time),
}

export const reports = answer({
  reports: listOf(
    answer(
      { ...summary, count: amount('How many expenses it holds') },
      {
        waitingFor: {
          ...listOf(text),
          description: 'With `details`, the names of those who can approve it now. Empty when it waits for no approval',
        },
        returned: {
          ...nullable(answer({ action: { type: 'string', enum: RETURNS }, reason: nullable(text) })),
          description: 'With `details`, how a draft was sent back to its owner. Null when it was not',
        },
      },
    ),
  ),
  next: nullable(text),
  owed: {
    ...answer({ amount: whole, currency: text }),
    description: 'What was approved and is not reimbursed yet, whatever the page and the state that are asked for',
  },
})

export const createdReport = answer({ id: text, number: whole, version: whole })
export const changedReport = answer({ version: whole })

export const wholeReport = answer({
  ...summary,
  round: whole,
  level: { type: 'integer', enum: [1, 2] },
  owner: person,
  totals: listOf(answer({ currency: text, amount: whole })),
  asSentInRound: {
    ...nullable(whole),
    description:
      'The round that is shown as it was sent, to whoever may not see what its owner changes. Null: as it is now',
  },
  reversedBy: {
    ...nullable(
      answer({
        id: { ...nullable(text), description: 'Null for whoever may not read the reversal' },
        reason: nullable(text),
        at: time,
      }),
    ),
    description: 'The report that takes this one back: what was owed for it is deducted again',
  },
  expenses: listOf(
    answer(
      { ...expense.properties, findings: listOf(answer(foundParts, maybeFound)), comments: listOf(comment) },
      { corrected },
    ),
  ),
  comments: { ...listOf(comment), description: 'About the report, or about an expense that has left it' },
  steps: listOf(
    answer({
      round: whole,
      action: { type: 'string', enum: reportStep.action.enumValues },
      from: { ...nullable(state), enum: [...report.state.enumValues, null] },
      to: state,
      by: nullable(person),
      reason: nullable(text),
      at: time,
    }),
  ),
  approvals: listOf(
    answer({
      round: whole,
      level: { type: 'integer', enum: [1, 2] },
      decision: { type: 'string', enum: ['approved', 'refused', 'correction'] },
      by: person,
      actingFor: nullable(person),
      reason: nullable(text),
      at: time,
    }),
  ),
  actions: { ...listOf({ type: 'string', enum: REPORT_ACTIONS }), description: 'What the caller can do now' },
  waitingFor: {
    ...listOf(text),
    description: 'The names of those who can do the next step. Of a draft, of those who can approve it once it is sent',
  },
})

export const sent = answer({
  total: whole,
  changedAmounts: {
    ...listOf(answer({ expenseId: text, from: nullable(whole), to: whole })),
    description: 'The amounts that were fixed otherwise than the person saw them: a newer rate, or the place of a trip',
  },
  version: whole,
})

export const submissionRefused = {
  type: 'object',
  required: ['code'],
  properties: {
    code: {
      type: 'string',
      enum: ['REPORT_EMPTY', 'EXPENSES_INCOMPLETE', 'UNCONFIRMED_FIELDS', 'RULE_BLOCKS', 'MILEAGE_RATE_MISSING'],
    },
    expenses: {
      ...listOf(answer({ id: text }, { missing: listOf(text), fields: listOf(text) })),
      description: 'With `EXPENSES_INCOMPLETE`, what is `missing`. With `UNCONFIRMED_FIELDS`, the doubtful `fields`',
    },
    findings: { ...blocking, description: 'With `RULE_BLOCKS`' },
  },
}
