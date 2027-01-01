import type { Reading } from '../../../expenses/reading/useReading.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { isFactField } from './facts.ts'
import type { Form } from './form.ts'
import styles from './NewExpense.module.css'
import type { Comparison } from './readingFields.ts'

type WhatApproversSeeProps = { reading: Reading; form: Form; compared: Comparison | null }

/** One line for all the fields: what was changed after a reading, or typed without one, is shown to whoever approves. */
export function WhatApproversSee({ reading, form, compared }: WhatApproversSeeProps) {
  const { t } = useTranslation()
  if (compared !== null) {
    const facts = reading.fields?.facts
    // The category is not on the receipt, so nobody is told of it. A fact for the policy was asked where none was read.
    const isTold = (name: string) => name !== 'kind' && (!isFactField(name) || facts?.[name] !== undefined)
    const isChanged = Object.entries(compared).some(([name, field]) => field === 'other' && isTold(name))
    return isChanged && <p className={styles.under}>{t('configure.reading.approver.changed')}</p>
  }
  const isTyped = form.merchant !== '' || form.amount !== null || form.spentOn !== null
  const isUnread = reading.state === 'failed' || reading.state === 'unread'
  return isUnread && isTyped && <p className={styles.under}>{t('configure.reading.approver.typed')}</p>
}
