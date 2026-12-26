import { formatAmount } from '@reimbear/core'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { EmptyState } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { ShownState } from './reviewData.ts'

/** In place of a table without a line. */
export function NothingToReview({ state }: { state: ShownState }) {
  const { t } = useTranslation()
  if (state === 'approved') return <EverythingReviewed />
  return <EmptyState title={t('accounting.review.none.title')}>{t('accounting.review.none.text')}</EmptyState>
}

function EverythingReviewed() {
  const { t } = useTranslation()
  const locale = useLocale()
  const { data } = useApi(() => api.GET('/api/review', { params: { query: { state: 'reviewed', limit: 1 } } }), [])
  const { expenses = 0, amount = 0, currency = '' } = data?.totals ?? {}
  return (
    <EmptyState
      illustration="approved"
      title={t('accounting.review.empty.title')}
      action={expenses > 0 && <Link to={EXPENSE_PATHS.exports}>{t('accounting.review.empty.action')}</Link>}
    >
      {expenses > 0
        ? t('accounting.review.empty.ready', { count: expenses, amount: formatAmount(amount, currency, locale) })
        : t('accounting.review.empty.text')}
    </EmptyState>
  )
}
