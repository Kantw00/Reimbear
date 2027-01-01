import { Alert, Badge, Button } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { ApproveIcon } from '../../../icons/index.ts'
import styles from './BankAccount.module.css'
import type { OwnAccounts } from './BankAccount.tsx'
import { PaymentSlip } from './PaymentSlip.tsx'
import { dayOfRefusal } from './RefusedAccount.tsx'
import { WhoSeesIt } from './WhoSeesIt.tsx'

type SavedAccountProps = { accounts: OwnAccounts; company: string; onChange: () => void }

/** The account that is used, or the one that waits: the older one is then not paid either. */
export function SavedAccount({ accounts, company, onChange }: SavedAccountProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { confirmed, pending, refused } = accounts
  const older = confirmed ?? accounts.held
  const shown = pending ?? confirmed
  if (!shown) return null
  return (
    <div className={styles.columns}>
      <div className={styles.form}>
        {pending ? (
          <>
            <div className={styles.status}>
              <Badge tone="accent">{t('notices.bank.pending.badge')}</Badge>
              <h3>{t(older ? 'notices.bank.pending.changedTitle' : 'notices.bank.pending.title')}</h3>
              <p>
                {older ? t('notices.bank.pending.changedText', { end: older.ibanEnd }) : t('notices.bank.pending.text')}
              </p>
            </div>
            <Steps />
            {older && (
              <Alert kind="warning" title={t('notices.bank.pending.notYou')}>
                {t('notices.bank.pending.notYouText')}
              </Alert>
            )}
          </>
        ) : (
          <>
            {refused && (
              <Alert kind="warning" title={t('notices.bank.refused.changedTitle')}>
                {t('notices.bank.refused.changedText', {
                  end: refused.ibanEnd,
                  date: dayOfRefusal(refused, locale),
                })}
              </Alert>
            )}
            <div className={styles.status}>
              <Badge tone="success">{t('notices.bank.confirmed.badge')}</Badge>
              <h3>{t('notices.bank.confirmed.title')}</h3>
              <p>{t('notices.bank.confirmed.text')}</p>
            </div>
          </>
        )}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onChange}>
            {t('notices.bank.change')}
          </Button>
        </div>
        {!pending && <p className={styles.quiet}>{t('notices.bank.changeStops')}</p>}
      </div>
      <div className={styles.aside}>
        <PaymentSlip
          name={shown.name}
          iban={t('notices.bank.slip.endsIn', { end: shown.ibanEnd })}
          national={shown.national}
          address={shown.address}
          from={company}
        />
        <WhoSeesIt isWhole={shown.national !== null} />
      </div>
    </div>
  )
}

/** The way of an account that was entered: the first step is done, and someone else takes the second. */
function Steps() {
  const { t } = useTranslation()
  return (
    <ol className={styles.steps} aria-label={t('notices.bank.pending.steps.label')}>
      <li data-done>
        <span className={styles.mark}>
          <ApproveIcon size={16} />
        </span>
        {t('notices.bank.pending.steps.entered')}
      </li>
      <li aria-current="step">
        <span className={styles.mark} />
        {t('notices.bank.pending.steps.confirmed')}
      </li>
      <li>
        <span className={styles.mark} />
        {t('notices.bank.pending.steps.used')}
      </li>
    </ol>
  )
}
