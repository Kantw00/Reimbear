import { useId } from 'react'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './BankAccount.module.css'

export function WhoSeesIt() {
  const { t } = useTranslation()
  const title = useId()
  return (
    <section className={styles.sees} aria-labelledby={title}>
      <h3 id={title}>{t('notices.bank.sees.title')}</h3>
      <p>{t('notices.bank.sees.accounting')}</p>
      <p>{t('notices.bank.sees.you')}</p>
      <p>{t('notices.bank.sees.others')}</p>
    </section>
  )
}
