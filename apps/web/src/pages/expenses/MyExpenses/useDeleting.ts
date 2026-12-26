import { useErrorText } from '../../../api/errors.ts'
import { useToast } from '../../../components/index.ts'
import { deleteExpense } from '../../../expenses/DeleteExpenses/deleteExpense.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { OwnExpense } from './items.ts'
import type { Gone } from './useGone.ts'
import { expensePath } from './useSending.ts'
import type { Held, Place, Turn } from './useTurn.ts'
import type { Words } from './useWords.ts'

/** An expense and the id of its line, which is that of its report when it came back. */
export type InLine = { line: string; own: OwnExpense }

/** Deletes expenses, one after the other, and holds back what could not go, with its reason. */
export function useDeleting(reload: () => Promise<void>, words: Words, turn: Turn, gone: Gone) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()

  /** `onAnswered` gets the expenses that the server said something about, before the page is loaded again. */
  return (place: Place, chosen: readonly InLine[], onAnswered: (ids: readonly string[]) => void) => {
    const lines = chosen.map(({ line }) => line)
    return turn.take(place, lines, async (hold) => {
      const deleted: InLine[] = []
      const kept: Held[] = []
      for (const each of chosen) {
        const { id } = each.own.expense
        const refusal = await deleteExpense(id)
        if (refusal === null) deleted.push(each)
        else if (refusal.isAboutIt) {
          kept.push({ id, name: words.name(each.own), to: expensePath(each.own), code: refusal.code, findings: [] })
        } else {
          toast.show({ kind: 'danger', message: errorText(refusal.code) })
          break
        }
      }
      hold(kept)
      gone.leave(deleted.map(({ line }) => line))
      if (deleted.length > 0) {
        toast.show({ kind: 'success', message: t('expenses.delete.done', { count: deleted.length }) })
      }
      onAnswered([...deleted.map(({ own }) => own.expense.id), ...kept.map(({ id }) => id)])
      if (deleted.length + kept.length > 0) await reload()
    })
  }
}

export type Deleting = ReturnType<typeof useDeleting>
