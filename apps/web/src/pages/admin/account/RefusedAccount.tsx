import { Badge, Button } from '../../../components/index.ts'
import { dateLocale } from '../../../i18n/dates.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './BankAccount.module.css'
import type { OwnAccounts } from './BankAccount.tsx'
import { PaymentSlip } from './PaymentSlip.tsx'
import { WhoSeesIt } from './WhoSeesIt.tsx'

type Refused = NonNullable<OwnAccounts['refused']>

/** "11 March", on which an account was refused. */
export const dayOfRefusal = ({ refusedAt }: Refused, language: string) =>
  new Intl.DateTimeFormat(dateLocale(language), { day: 'numeric', month: 'long' }).format(new Date(refusedAt))

type RefusedAccountProps = { account: Refused; held: OwnAccounts['held']; company: string; onEnter: () => void }

/**
 * The account that was refused, for someone who is paid to no other. One that they had before is held: nobody knows
 * which of the two is right until they or the accounting say so.
 */
export function RefusedAccount({ account, held, company, onEnter }: RefusedAccountProps) {
  const { t, i18n } = useTranslation()
  const date = dayOfRefusal(account, i18n.language)
  return (
    <div className={styles.columns}>
      <div className={styles.form}>
        <div className={styles.status}>
          <Badge tone="danger">{t('notices.bank.refused.badge')}</Badge>
          <h3>{t('notices.bank.refused.title')}</h3>
          <p>
            {held
              ? t('notices.bank.refused.heldText', { date, end: held.ibanEnd })
              : t('notices.bank.refused.text', { date })}
          </p>
        </div>
        <div className={styles.actions}>
          <Button onClick={onEnter}>{t('notices.bank.refused.again')}</Button>
        </div>
      </div>
      <div className={styles.aside}>
        <PaymentSlip
          name={account.name}
          iban={t('notices.bank.slip.endsIn', { end: account.ibanEnd })}
          address={account.address}
          from={company}
        />
        <WhoSeesIt />
      </div>
    </div>
  )
}
