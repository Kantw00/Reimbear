import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { ContentRead } from './contentRead.ts'
import type { OwnExpense } from './items.ts'
import { expensePath } from './useSending.ts'
import type { Held, Turn } from './useTurn.ts'
import type { Words } from './useWords.ts'

/** An expense whose receipt was read without a doubt, with what was read. */
export type SureExpense = { own: OwnExpense; read: ContentRead }

/** Fills expenses in from their receipts, without opening them. */
export function useSaving(reload: () => Promise<void>, words: Words, turn: Turn) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()

  return (chosen: readonly SureExpense[]) => {
    const ids = chosen.map(({ own }) => own.expense.id)
    return turn.take('waiting', ids, async (hold) => {
      let complete = 0
      const kept: Held[] = []
      for (const { own, read } of chosen) {
        const { id, version } = own.expense
        const { data, error, response } = await api.PATCH('/api/expenses/{id}', {
          params: { path: { id } },
          body: { version, ...read },
        })
        // One that still lacks something, such as an exchange rate, says so on its line.
        if (data) complete += data.missing.length === 0 ? 1 : 0
        else if (isAboutIt(response)) {
          kept.push({ id, name: words.name(own), to: expensePath(own), code: codeOf(error), findings: [] })
        } else {
          toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
          break
        }
      }
      hold(kept)
      if (complete > 0) {
        toast.show({
          kind: 'success',
          title: t('expenses.home.saved.title', { count: complete }),
          message: t('expenses.home.saved.text', { count: complete }),
        })
      }
      await reload()
    })
  }
}

/** Whether a refusal is about this expense. After any other, the next one would be refused too. */
const isAboutIt = ({ status }: Response) => [400, 404, 409, 422].includes(status)
