import { useLocale, useTranslation } from '../../i18n/index.ts'
import type { MissingFact } from './answer.ts'
import styles from './Slip.module.css'

/** That a limit was not checked, and why. It is held against nobody. */
export function Unchecked({ facts }: { facts: readonly MissingFact[] }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const what = new Intl.ListFormat(locale).format(facts.map((fact) => t(`policy.approval.facts.${fact}`)))
  return <p className={styles.unchecked}>{t('policy.approval.notChecked', { count: facts.length, what })}</p>
}
