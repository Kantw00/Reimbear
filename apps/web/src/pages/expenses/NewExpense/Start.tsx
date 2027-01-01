import { formatAmount } from '@reimbear/core'
import { useLocation, useNavigate } from 'react-router'
import { useCompany } from '../../../api/company.tsx'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Button } from '../../../components/index.ts'
import { PolicyLink } from '../../../expenses/PolicyLink.tsx'
import { ReceiptToRead } from '../../../expenses/reading/ReceiptToRead.tsx'
import type { Reader } from '../../../expenses/reading/useReader.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Start.module.css'
import type { FormLists } from './useFormLists.ts'

type StartProps = {
  formLists: FormLists
  reader: Reader
  /** That of the company. */
  currency: string
  /** With the receipt, or with null for an expense that has none. */
  onBegin: (file: File | null) => void
}

/** Before anything is known of an expense: its receipt, or the ways on without one. */
export function Start({ formLists: { receiptRule, areRulesKnown, hasPolicy }, reader, currency, onBegin }: StartProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const navigate = useNavigate()
  // Names the report that the person came from, if any.
  const { search } = useLocation()
  const company = useCompany().current?.name ?? ''

  function rule(): string {
    const above = receiptRule?.amount ?? null
    if (receiptRule === null || above === null) return t('expenses.form.start.noneAsked', { company })
    const isStrict = receiptRule.level === 'block'
    if (above === 0) return t(`expenses.form.start.${isStrict ? 'neededAlways' : 'askedAlways'}`, { company })
    const amount = formatAmount(above, currency, locale)
    return t(`expenses.form.start.${isStrict ? 'neededAbove' : 'askedAbove'}`, { company, amount })
  }

  return (
    <div className={styles.start}>
      <div className={styles.drop}>
        <ReceiptToRead reader={reader} onFile={onBegin} />
      </div>
      <div className={styles.beside}>
        <h2>{t('expenses.form.start.title')}</h2>
        {areRulesKnown && <p>{rule()}</p>}
        <Button variant="secondary" onClick={() => onBegin(null)}>
          {t('expenses.form.start.without')}
        </Button>
        <p>{t('expenses.form.start.trip')}</p>
        <Button variant="secondary" onClick={() => void navigate({ pathname: EXPENSE_PATHS.mileage, search })}>
          {t('expenses.form.start.addTrip')}
        </Button>
        {hasPolicy && <PolicyLink />}
      </div>
    </div>
  )
}
