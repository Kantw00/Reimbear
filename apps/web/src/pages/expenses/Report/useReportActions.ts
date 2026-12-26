import type { paths } from '@reimbear/api-types'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { thingOf, type WholeReport } from './reportData.ts'

type Submission = paths['/api/reports/{id}/submit']['post']
type SubmissionRefusal = Partial<Submission['responses'][422]['content']['application/json']>
export type Explanations = Submission['requestBody']['content']['application/json']['explanations']
export type ChangedAmounts = Submission['responses'][200]['content']['application/json']['changedAmounts']

/** Why an action did not happen. For a report that was not sent, also what stands in the way, by expense. */
export type Refused = Pick<SubmissionRefusal, 'expenses' | 'findings'> & {
  action: 'submit' | 'withdraw' | 'approve'
  code: string
}
export type Decision = 'refuse' | 'ask-correction'
type Changes = { title?: string; add?: string[]; remove?: string[] }

const DECISIONS = { approve: 'approved', refuse: 'refused', 'ask-correction': 'correction' } as const

/** Whether what a person did in a round is done in the report as it is now, although no answer said so. */
function hasArrived(
  action: Refused['action'] | Decision,
  round: number,
  now: WholeReport,
  userId: string | undefined,
): boolean {
  if (action === 'submit') return now.round === round && now.state !== 'draft'
  if (action === 'withdraw') {
    return now.round > round && now.state === 'draft' && now.steps.at(-1)?.action === 'withdraw'
  }
  return now.approvals.some(
    (each) => each.round === round && each.by.userId === userId && each.decision === DECISIONS[action],
  )
}

/**
 * What a person can do to a report. Whatever the server answers, the report is asked for again: a refusal often means
 * that it changed, and an answer that was lost on the way can have been a good one. `read` gives it as it is then, or
 * null when it could not be read.
 */
export function useReportActions(report: WholeReport, read: () => Promise<WholeReport | null>) {
  const { t } = useTranslation()
  const toast = useToast()
  const userId = useSession().user?.id
  const [busy, setBusy] = useState<Refused['action'] | null>(null)
  const [refused, setRefused] = useState<(Refused & { round: number }) | null>(null)
  /** The amounts that the last submission fixed otherwise than the person saw them. */
  const [changed, setChanged] = useState<ChangedAmounts>([])
  const { id, version, round } = report
  const params = { path: { id } }
  const thing = thingOf(report)
  const tell = (title: string, message: string) => toast.show({ kind: 'success', title, message })

  /** Gives null once it is done, also when only the report says so, or else why it is not. */
  async function attempt<Why extends { code: string }>(
    action: Refused['action'] | Decision,
    act: () => Promise<Why | null>,
    done: () => void,
  ): Promise<Why | null> {
    const refusal = await act()
    if (refusal === null) done()
    const now = await read()
    if (refusal === null || now === null || !hasArrived(action, round, now, userId)) return refusal
    done()
    return null
  }

  async function during(action: Refused['action'], act: () => Promise<Omit<Refused, 'action'> | null>, told: string) {
    const message = {
      submit: t('reports.told.sentText'),
      withdraw: t('reports.told.withdrawnText'),
      approve: t('reports.told.decidedText', { name: report.owner.name }),
    }[action]
    setBusy(action)
    setRefused(null)
    const refusal = await attempt(action, act, () => tell(told, message))
    setRefused(refusal && { action, round, ...refusal })
    setBusy(null)
  }

  return {
    busy,
    // The page can have read it again since, by a press on "Try again".
    refused: refused && hasArrived(refused.action, refused.round, report, userId) ? null : refused,
    changed,

    submit: (explanations: Explanations) =>
      during(
        'submit',
        async () => {
          const { data, error } = await api.POST('/api/reports/{id}/submit', {
            params,
            body: { version, explanations },
          })
          setChanged(data?.changedAmounts ?? [])
          if (!error) return null
          const { expenses, findings } = error as SubmissionRefusal
          return { code: codeOf(error), ...(expenses && { expenses }), ...(findings && { findings }) }
        },
        t(`reports.told.sent.${thing}`),
      ),

    withdraw: () =>
      during(
        'withdraw',
        async () => {
          const { error } = await api.POST('/api/reports/{id}/withdraw', { params, body: { version } })
          if (error) return { code: codeOf(error) }
          setChanged([])
          return null
        },
        t(`reports.told.withdrawn.${thing}`),
      ),

    approve: () =>
      during(
        'approve',
        async () => {
          const { error } = await api.POST('/api/approvals/{id}/approve', { params, body: { version } })
          return error ? { code: codeOf(error) } : null
        },
        t('reports.told.approve'),
      ),

    /** The dialog that asked for the reason shows a refusal itself, as do those of the next two. */
    async giveBack(decision: Decision, reason: string): Promise<string | null> {
      const refusal = await attempt(
        decision,
        async () => {
          const { error } = await api.POST(`/api/approvals/{id}/${decision}`, { params, body: { version, reason } })
          return error ? { code: codeOf(error) } : null
        },
        () => tell(t(`reports.told.${decision}`), t('reports.told.decidedText', { name: report.owner.name })),
      )
      return refusal?.code ?? null
    },

    async change(changes: Changes): Promise<string | null> {
      const { error } = await api.PATCH('/api/reports/{id}', { params, body: { version, ...changes } })
      if (!error) {
        if (changes.add) tell(t('reports.told.added'), t('reports.told.addedText'))
        if (changes.remove) tell(t('reports.told.removed'), t('reports.told.removedText'))
        if (changes.title) tell(t('reports.told.renamed'), t('reports.told.renamedText', { title: changes.title }))
      }
      await read()
      return error ? codeOf(error) : null
    },

    async remove(): Promise<string | null> {
      const { error } = await api.DELETE('/api/reports/{id}', { params })
      if (error) {
        await read()
        return codeOf(error)
      }
      tell(t('reports.told.deleted'), t('reports.told.deletedText'))
      return null
    },
  }
}

export type ReportActions = ReturnType<typeof useReportActions>
