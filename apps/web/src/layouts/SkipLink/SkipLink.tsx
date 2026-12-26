import { useTranslation } from '../../i18n/index.ts'
import styles from './SkipLink.module.css'

/** Where the skip link leads: give this identifier, and `tabIndex={-1}`, to the main part of the screen. */
export const MAIN_ID = 'main'

/**
 * The first stop of the Tab key on a screen: a link to the main part, past the banner and the navigation. It shows
 * only while it has the focus.
 */
export function SkipLink() {
  const { t } = useTranslation()
  return (
    <a href={`#${MAIN_ID}`} className={styles.skip}>
      {t('common.skipToContent')}
    </a>
  )
}
