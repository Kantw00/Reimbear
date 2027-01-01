import type { PolicyLevel } from '@reimbear/core'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './configure.module.css'

/** What a rule does, in one word. */
export function LevelWord({ level }: { level: PolicyLevel | 'off' }) {
  const { t } = useTranslation()
  return (
    <span className={styles.level} data-level={level}>
      {t(`configure.parts.levels.${level}`)}
    </span>
  )
}
