import { type ReactNode, useState } from 'react'
import { flushSync } from 'react-dom'
import { isOfPolicy } from '../../../expenses/policy/answer.ts'
import { withRulesOf } from '../../../expenses/policy/useFound.ts'
import type { Explanation } from '../../../expenses/saidBefore.ts'
import { ExplainDialog, explanationKey } from './dialogs.tsx'
import { type Explainable, type ToExplain, warnedBy } from './reportData.ts'

type Asked = {
  toExplain: readonly ToExplain[]
  send: (said: Explanation[]) => void
  onCancel: (() => void) | undefined
}

export type ExplainFirst = (
  expenses: readonly Explainable[],
  /** What goes along already: what was said the last time. */
  known: readonly Explanation[],
  /** Sends them, with what was written now. */
  send: Asked['send'],
  onCancel?: () => void,
) => void

/**
 * For a place that sends expenses without showing them: whoever is above the policy is asked why before they leave, as
 * the form and the page of a report do. What was explained before is not asked again, and nobody has to answer.
 */
export function useExplainFirst(sendLabel: string): { explainFirst: ExplainFirst; dialog: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null)
  /** What was written stays, should the request fail. */
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(new Map())

  const explainFirst: ExplainFirst = (expenses, known, send, onCancel) => {
    const isKnown = ({ expense, kind }: ToExplain) =>
      known.some((said) => said.expenseId === expense.id && said.kind === kind)
    const withRules = expenses.map((expense) => ({
      ...expense,
      findings: withRulesOf(expense.findings, expense.policy ?? null),
    }))
    const toExplain = warnedBy(withRules).filter((each) => isOfPolicy(each.kind) && !isKnown(each))
    if (toExplain.length === 0) send([])
    else setAsked({ toExplain, send, onCancel })
  }

  const dialog = asked && (
    <ExplainDialog
      toExplain={asked.toExplain}
      texts={texts}
      onWrite={(key, text) => setTexts(new Map(texts).set(key, text))}
      sendLabel={sendLabel}
      isSending={false}
      onClose={() => {
        setAsked(null)
        asked.onCancel?.()
      }}
      onSend={() => {
        // The focus is back where it was before the sending looks where it is.
        flushSync(() => setAsked(null))
        asked.send(
          asked.toExplain.flatMap((each) => {
            const text = texts.get(explanationKey(each))?.trim()
            return text ? [{ expenseId: each.expense.id, kind: each.kind, text }] : []
          }),
        )
      }}
    />
  )
  return { explainFirst, dialog }
}
