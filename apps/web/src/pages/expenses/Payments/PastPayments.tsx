import { useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Badge, Table, useToast } from '../../../components/index.ts'
import { Amount } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDates } from '../Exports/dates.ts'
import page from '../Exports/page.module.css'
import { TextButton } from '../Exports/TextButton.tsx'
import { type Payment, savePayment } from './paymentFiles.ts'

/** The payments that are over: carried out by the bank, or cancelled. */
export function PastPayments({ payments }: { payments: Payment[] }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const dates = useDates()
  const [isSaving, setSaving] = useState(false)

  async function download(id: string) {
    setSaving(true)
    const code = await savePayment(id)
    setSaving(false)
    if (code !== null) toast.show({ kind: 'danger', message: errorText(code) })
  }

  return (
    <Table
      className={page.list}
      caption={t('accounting.payment.past.title')}
      hideCaption
      rows={payments}
      rowKey={({ id }) => id}
      columns={[
        {
          id: 'name',
          header: t('accounting.payment.past.name'),
          cell: ({ number }) => t('accounting.payment.prepared.title', { number }),
        },
        {
          id: 'people',
          header: t('accounting.payment.past.people'),
          align: 'end',
          cell: (payment) => payment.payments.length,
        },
        {
          id: 'closed',
          header: t('accounting.payment.past.closed'),
          cell: ({ closedAt, closedBy, cancelReason: reason }) => {
            if (closedAt === null || closedBy === null) return null
            const closed = { date: dates.dayOf(closedAt), name: closedBy.name }
            return reason === null
              ? t('accounting.payment.past.closedBy', closed)
              : t('accounting.payment.past.closedFor', { ...closed, reason })
          },
        },
        {
          id: 'state',
          header: t('accounting.payment.past.state'),
          cell: ({ state }) =>
            state === 'reimbursed' ? (
              <Badge tone="success">{t('accounting.payment.past.reimbursed')}</Badge>
            ) : (
              <Badge>{t('accounting.payment.past.cancelled')}</Badge>
            ),
        },
        {
          id: 'amount',
          header: t('accounting.payment.ready.amount'),
          align: 'end',
          cell: ({ total, currency }) => <Amount amount={total} currency={currency} />,
        },
        {
          id: 'file',
          header: t('accounting.payment.past.file'),
          // The server no longer gives the file of a cancelled payment: it must not reach the bank.
          cell: ({ id, number, state, hasFile }) =>
            state === 'reimbursed' &&
            hasFile && (
              <TextButton
                disabled={isSaving}
                of={t('accounting.payment.past.of', { number })}
                onClick={() => void download(id)}
              >
                {t('accounting.export.past.files')}
              </TextButton>
            ),
        },
      ]}
    />
  )
}
