import { useTranslation } from '../../../i18n/index.ts'
import { ReasonDialog } from './ReasonDialog.tsx'
import styles from './Review.module.css'
import type { Group } from './reviewData.ts'

type SendBackDialogProps = {
  chosen: readonly Group[]
  money: (amount: number) => string
  reason: string
  onReason: (reason: string) => void
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}

/** A correction that only the employee can make. A report goes back whole. */
export function SendBackDialog({ chosen, money, reason, onReason, busy, onConfirm, onClose }: SendBackDialogProps) {
  const { t } = useTranslation()
  const kind = chosen.length > 1 ? 'many' : chosen[0]?.report.single ? 'alone' : 'report'
  return (
    <ReasonDialog
      title={t(`accounting.review.back.title.${kind}`, { count: chosen.length })}
      description={t(`accounting.review.back.text.${kind}`)}
      action={t('accounting.review.sendBack')}
      hint={t('accounting.review.back.hint')}
      reason={reason}
      onReason={onReason}
      busy={busy}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <ul className={styles.back}>
        {chosen.map(({ report, owner }) => (
          <li key={report.id}>
            <strong>{report.title}</strong>
            <span>
              {owner}, {money(report.amount)}
            </span>
          </li>
        ))}
      </ul>
    </ReasonDialog>
  )
}
