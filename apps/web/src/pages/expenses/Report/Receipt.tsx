import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi, usePolling } from '../../../api/useApi.ts'
import { Alert, Button, Spinner } from '../../../components/index.ts'
import { ReceiptView } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Report.module.css'
import type { ReportExpense } from './reportData.ts'

/** How often a receipt that is still being prepared is asked for again. */
const EVERY = 2000

/** The receipt of an expense, or why there is none. */
export function Receipt({ expense }: { expense: Pick<ReportExpense, 'receiptId' | 'trip'> }) {
  const { t } = useTranslation()
  if (expense.receiptId !== null) return <StoredReceipt id={expense.receiptId} />
  return <p className={styles.noReceipt}>{t(`reports.noReceipt.${expense.trip ? 'trip' : 'purchase'}`)}</p>
}

function StoredReceipt({ id }: { id: string }) {
  const { t } = useTranslation()
  const errorText = useErrorText('receipt')
  const { data, code, reload } = useApi(() => api.GET('/api/receipts/{id}', { params: { path: { id } } }), [id])
  usePolling(reload, data?.preview.state === 'pending' ? EVERY : null)
  if (data) return <ReceiptView receipt={data} />
  if (code === null) return <Spinner />
  return (
    <Alert kind="danger">
      <p>{errorText(code)}</p>
      <Button variant="quiet" onClick={() => void reload()}>
        {t('reports.retry')}
      </Button>
    </Alert>
  )
}
