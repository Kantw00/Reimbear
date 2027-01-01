import { useId } from 'react'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './BankAccount.module.css'

/** `isWhole` is for an account without an IBAN: its owner sees every digit, because nothing else tells a wrong one. */
export function WhoSeesIt({ isWhole }: { isWhole: boolean }) {
  const { t } = useTranslation()
  const title = useId()
  return (
    <section className={styles.sees} aria-labelledby={title}>
      <h3 id={title}>{t('notices.bank.sees.title')}</h3>
      <p>{t('notices.bank.sees.accounting')}</p>
      <p>{t(isWhole ? 'notices.bank.sees.youWhole' : 'notices.bank.sees.you')}</p>
      <p>{t('notices.bank.sees.others')}</p>
    </section>
  )
}
