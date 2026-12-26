import { useTranslation } from '../../../i18n/index.ts'
import type { Retention } from '../types.ts'
import { useFormats } from '../useFormats.ts'

type Unsent = { reports: number; expenses: number; receipts: number }

/** Numbers of things in words, as in "1 report, 3 expenses and 2 receipts". What there is none of is left out. */
export function useCounts() {
  const { t } = useTranslation()
  const formats = useFormats()
  const join = (counts: [kind: 'reports' | 'expenses' | 'receipts' | 'others', count: number][]) => {
    const some = counts.filter(([, count]) => count > 0)
    return formats.names(
      (some.length > 0 ? some : counts.slice(0, 1)).map(([kind, count]) =>
        t(`admin.oldData.counts.${kind}`, { count }),
      ),
    )
  }
  const unsent = ({ reports, expenses, receipts }: Unsent) =>
    join([
      ['reports', reports],
      ['expenses', expenses],
      ['receipts', receipts],
    ])
  return {
    unsent,
    /** What someone who has left never sent. Without any of it, only their settings and notices are left. */
    unsentOrSettings: (left: Unsent) =>
      left.reports + left.expenses + left.receipts > 0 ? unsent(left) : t('admin.oldData.leavers.onlySettings'),
    due: ({ reports, others }: Pick<Retention, 'reports' | 'others'>) =>
      join([
        ['reports', reports],
        ['others', others],
      ]),
  }
}
