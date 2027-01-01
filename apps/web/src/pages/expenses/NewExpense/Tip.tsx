import { useState } from 'react'
import { AmountField } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { Form } from './form.ts'
import page from './NewExpense.module.css'
import { ReadMark } from './ReadMark.tsx'
import { amountRead } from './readingFields.ts'
import type { ReadFields } from './useReadFields.ts'

type TipProps = { form: Form; currency: string; reading: ReadFields; error: string | undefined }

/** The tip, for the receipts that have one. It is part of the amount. */
export function Tip({ form, currency, reading, error }: TipProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [isAsked, setAsked] = useState(form.tip !== null)
  // Once there was a tip its field stays, also while nothing in it can be read: it must not go away under the hands.
  if (!isAsked && form.tip !== null) setAsked(true)
  const read = reading.read?.tip.value ?? null
  // Most receipts have none, and a reading then says zero.
  if (!isAsked && form.tip === null && !read && !reading.doubted.includes('tip')) {
    return (
      <button type="button" className={page.textButton} onClick={() => setAsked(true)}>
        {t('expenses.form.tip.add')}
      </button>
    )
  }
  return (
    <div data-field="tip">
      <AmountField
        label={t('expenses.form.tip.label')}
        hint={t('expenses.form.tip.hint')}
        optional
        currency={currency}
        value={form.tip}
        onChange={(tip) => reading.edit('tip', () => ({ tip }))}
        onAsk={(isAsking) => reading.ask('tip', 'tip', isAsking)}
        error={error}
      />
      <ReadMark
        name="tip"
        reading={reading}
        value={reading.read && read ? amountRead(reading.read, read, locale) : null}
      />
    </div>
  )
}
