import { useState } from 'react'
import { Dialog } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AboutReimbear } from './AboutReimbear.tsx'
import styles from './about.module.css'

/** What Reimbear is, behind one small link, for a page that is about something else. */
export function AboutLink() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={styles.open} onClick={() => setOpen(true)}>
        {t('about.title')}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('about.title')}>
        <AboutReimbear />
      </Dialog>
    </>
  )
}
