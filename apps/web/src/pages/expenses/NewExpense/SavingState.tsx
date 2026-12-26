import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './NewExpense.module.css'
import { isFinal } from './saver.ts'
import type { Draft } from './useDraft.ts'

type SavingStateProps = {
  draft: Draft
  /** Why the last request failed. */
  failure: { code: string; part: string | null } | null
  /** What was typed and is not saved with the rest, in words. */
  unsaved: readonly string[]
  onReload: () => void
}

/** Whether what is typed is on the server, and what to do when it is not. */
export function SavingState({ draft: { state, save }, failure, unsaved, onReload }: SavingStateProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('oneExpense')
  if (failure === null) {
    const parts = new Intl.ListFormat(locale).format(unsaved)
    const text = () => {
      if (state === 'waiting' || state === 'saving') return t('expenses.form.save.saving')
      if (unsaved.length > 0) return t(`expenses.form.save.${state === 'saved' ? 'partly' : 'unfinished'}`, { parts })
      return state === 'saved' ? t('expenses.form.save.saved') : null
    }
    return text() && <p className={styles.under}>{text()}</p>
  }
  // Without an answer nobody knows whether the expense has left, so the message alone says what to do.
  const isUnknown = state !== 'failed' && failure.code === 'UNKNOWN'
  const title = t(state === 'failed' ? 'expenses.form.save.failed' : 'expenses.form.save.notSent')
  return (
    // It takes the focus when a press on a button came to nothing.
    <div data-field="status" tabIndex={-1} className={styles.status}>
      <Alert kind="danger" {...(!isUnknown && { title })}>
        <p>{errorText(failure.code)}</p>
        {isFinal(failure.code) ? (
          <Button variant="secondary" onClick={onReload}>
            {t('expenses.form.save.reload')}
          </Button>
        ) : (
          state === 'failed' && (
            <Button variant="secondary" onClick={() => void save()}>
              {t('expenses.form.save.retry')}
            </Button>
          )
        )}
      </Alert>
    </div>
  )
}
