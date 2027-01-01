import { formatAmount } from '@reimbear/core'
import { generatePath } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { useToast } from '../../../components/index.ts'
import { type Explanation, saidBefore } from '../../../expenses/saidBefore.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { OwnExpense } from './items.ts'
import { type Draft, readReport } from './load.ts'
import type { Gone } from './useGone.ts'
import type { Held, Turn } from './useTurn.ts'
import type { Words } from './useWords.ts'

export const reportPath = (id: string) => generatePath(EXPENSE_PATHS.report, { id })
/** One that was sent before keeps the page that tells its story. */
export const expensePath = ({ expense, reportId }: Pick<OwnExpense, 'expense' | 'reportId'>) =>
  reportId === null
    ? generatePath(expense.trip ? EXPENSE_PATHS.trip : EXPENSE_PATHS.expense, { id: expense.id })
    : reportPath(reportId)

/** The most expenses that one request sends. */
const AT_ONCE = 50

/** After these a report can be on its way all the same: the answer was lost, or that to an earlier try. */
const PERHAPS_SENT = ['UNKNOWN', 'REPORT_NOT_DRAFT']

/** What became of a report that arrived although no answer said so, or null when it did not. */
async function arrived({ id, total }: Draft, error: unknown) {
  if (!PERHAPS_SENT.includes(codeOf(error))) return null
  const { data: now } = await readReport(id)
  if (!now || now.state === 'draft') return null
  return { total: now.total, isChanged: now.total !== total }
}

/** Sends expenses on their own and reports, says where they went, and holds back what could not be sent, with its reason. */
export function useSending(reload: () => Promise<void>, words: Words, turn: Turn, gone: Gone) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()

  /** Tells who has it now, as the server knows. */
  async function tell(title: string, reportId: string, more = '') {
    const { data } = await readReport(reportId)
    const names = data?.waitingFor ?? []
    const who =
      data?.state === 'submitted' && names.length === 0
        ? t('expenses.home.sent.nobody')
        : names.length === 0 || names.length > 2
          ? t('expenses.home.sent.byOne')
          : t('expenses.home.sent.by', { names: words.anyOf(names) })
    toast.show({ kind: 'success', title, message: `${who} ${more}`.trim() })
  }

  const refused = (code: string) => toast.show({ kind: 'danger', message: errorText(code) })

  /**
   * Gives the expenses that the server said something about. The others can be sent again. `said` is what their owner
   * wrote just now of what a rule found.
   */
  const sendExpenses = async (
    chosen: readonly OwnExpense[],
    said: readonly Explanation[] = [],
  ): Promise<readonly string[]> => {
    const ids = chosen.map(({ expense }) => expense.id)
    const answered: string[] = []
    await turn.take('unsent', ids, async (hold) => {
      const sent: { id: string; reportId: string }[] = []
      const kept: Held[] = []
      let failure: string | null = null
      for (let start = 0; start < chosen.length && failure === null; start += AT_ONCE) {
        const now = chosen.slice(start, start + AT_ONCE).map(({ expense }) => expense)
        const { data, error } = await api.POST('/api/expenses/submit', {
          body: {
            expenses: now.map(({ id, version }) => ({ id, version })),
            explanations: [
              ...saidBefore(now),
              ...said.filter(({ expenseId }) => now.some(({ id }) => id === expenseId)),
            ],
          },
        })
        if (error !== undefined) failure = codeOf(error)
        for (const { id, reportId, code, findings = [] } of data?.results ?? []) {
          answered.push(id)
          if (reportId !== null) sent.push({ id, reportId })
          const own = chosen.find(({ expense }) => expense.id === id)
          if (code !== null && own) kept.push({ id, name: words.name(own), to: expensePath(own), code, findings })
        }
      }
      hold(kept)
      if (failure !== null) refused(failure)
      const [first] = sent
      if (first) {
        gone.leave(sent.map(({ id }) => id))
        const title =
          chosen.length === 1
            ? t('expenses.home.sent.expense')
            : t('expenses.home.sent.expenses', { count: sent.length })
        // They all go to the same people, who approve what this person spends.
        await tell(title, first.reportId)
      }
      if (sent.length > 0 || kept.length > 0) await reload()
    })
    return answered
  }

  const sendReport = (report: Draft, said: readonly Explanation[] = []) =>
    turn.take('unsent', [report.id], async (hold) => {
      const { id, title, version, currency } = report
      const { data, error } = await api.POST('/api/reports/{id}/submit', {
        params: { path: { id } },
        body: { version, explanations: [...saidBefore(report.expenses), ...said] },
      })
      const sent = data
        ? { total: data.total, isChanged: data.changedAmounts.length > 0 }
        : await arrived(report, error)
      if (sent === null) {
        const findings = error !== undefined && 'findings' in error ? (error.findings ?? []) : []
        hold([{ id, name: title, to: reportPath(id), code: codeOf(error), findings }])
      } else {
        gone.leave([id])
        const total = formatAmount(sent.total, currency, locale)
        const more = sent.isChanged ? t('expenses.home.sent.changed', { total }) : ''
        await tell(t('expenses.home.sent.report'), id, more)
      }
      await reload()
    })

  return { sendExpenses, sendReport }
}

export type Sending = ReturnType<typeof useSending>
