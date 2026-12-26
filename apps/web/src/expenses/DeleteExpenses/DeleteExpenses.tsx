import { useState } from 'react'
import { useErrorText } from '../../api/errors.ts'
import { Alert, Button, Dialog } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './DeleteExpenses.module.css'

type DeleteExpensesProps = {
  /** What goes, with its name when there are several. */
  expenses: readonly { id: string; name?: string; receiptId: string | null; wasSent: boolean }[]
  onClose: () => void
  /** Deletes them. Gives the code of a refusal, or null when nothing is left for this dialog to say. */
  onDelete: () => Promise<string | null>
}

/**
 * Asks before expenses go, and says what goes with them and what stays. Once they are going, nothing here looks as if it
 * could stop that.
 */
export function DeleteExpenses({ expenses, onClose, onDelete }: DeleteExpensesProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [isDeleting, setDeleting] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const count = expenses.length
  const sent = expenses.filter(({ wasSent }) => wasSent).length
  const hasReceipt = expenses.some(({ receiptId, wasSent }) => receiptId !== null && !wasSent)

  async function confirm() {
    if (isDeleting) return
    setDeleting(true)
    setCode(await onDelete())
    setDeleting(false)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      busy={isDeleting}
      title={t('expenses.delete.title', { count })}
      description={t('expenses.delete.final')}
      actions={
        <>
          <Button variant="secondary" disabled={isDeleting} onClick={onClose}>
            {t('expenses.delete.cancel')}
          </Button>
          <Button variant="danger" loading={isDeleting} onClick={() => void confirm()}>
            {t('expenses.delete.action')}
          </Button>
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      {count > 1 && (
        <ul>
          {expenses.map(({ id, name }) => (
            <li key={id}>{name}</li>
          ))}
        </ul>
      )}
      {hasReceipt && <p>{t('expenses.delete.receipt', { count })}</p>}
      {sent > 0 && (
        <p>{sent === count ? t('expenses.delete.kept', { count }) : t('expenses.delete.someKept', { count: sent })}</p>
      )}
      <p role="status" className={styles.status}>
        {isDeleting && t('expenses.delete.running', { count })}
      </p>
    </Dialog>
  )
}
