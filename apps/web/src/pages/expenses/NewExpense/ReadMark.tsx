import { useTranslation } from '../../../i18n/index.ts'
import { ApproveIcon, WarningIcon } from '../../../icons/index.ts'
import type { ReadField } from './form.ts'
import styles from './ReadMark.module.css'
import type { ReadFields } from './useReadFields.ts'

type ReadMarkProps = {
  name: ReadField
  reading: ReadFields
  /** What was read, as a text, or null when the receipt does not say. */
  value: string | null
  /** The language of what was read, when it is known. */
  lang?: string | null
}

/**
 * Under a field: what was read on the receipt, once the field says something else, and the question to answer when the
 * reading was unsure. Whoever approves sees the same two values. The facts for the policy are fields like any other.
 */
export function ReadMark({ name, reading, value, lang = null }: ReadMarkProps) {
  const { t } = useTranslation()
  if (reading.compared === null) return null
  const field = reading.compared[name]
  const isDoubted = reading.doubted.includes(name)
  return (
    <>
      {isDoubted && (
        <div className={styles.question} data-mark>
          <p>
            <WarningIcon size={18} />
            {t('expenses.form.read.doubt')}
          </p>
          <button type="button" onClick={() => reading.confirm(name)}>
            {t(`expenses.form.read.confirm.${name}`)}
          </button>
        </div>
      )}
      {reading.isConfirmed(name) && field === 'same' && (
        <p className={styles.under} data-mark>
          <ApproveIcon size={18} /> {t('expenses.form.read.confirmed')}
        </p>
      )}
      <WasRead field={field} value={value} lang={lang} onUse={field === 'empty' ? reading.use(name) : undefined} />
    </>
  )
}

type WasReadProps = {
  /** How the field compares with what was read. */
  field: 'empty' | 'same' | 'other'
  value: string | null
  lang: string | null
  /** Puts what was read in the field. */
  onUse?: (() => void) | undefined
}

/** What was read, in quiet type, once the field says something else. */
export function WasRead({ field, value, lang, onUse }: WasReadProps) {
  const { t } = useTranslation()
  if (field === 'same' || (field === 'empty' && value === null)) return null
  if (value === null)
    return (
      <p className={styles.under} data-mark>
        {t('expenses.form.read.typed')}
      </p>
    )
  return (
    <p className={styles.under} data-mark>
      {t(field === 'other' ? 'expenses.form.read.changed' : 'expenses.form.read.onReceipt')}{' '}
      <span lang={lang ?? undefined}>{value}</span>
      {onUse && (
        <button type="button" onClick={onUse}>
          {t('expenses.form.read.use')}
        </button>
      )}
    </p>
  )
}
