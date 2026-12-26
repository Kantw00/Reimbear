import { useState } from 'react'
import { Button, Checkbox } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ExportIcon } from '../../../icons/index.ts'
import { AdminPage } from '../AdminPage.tsx'
import styles from '../admin.module.css'
import { useCopy } from '../useCopy.ts'

/** The new recovery codes, in place of the account page until they are saved. They are shown once and kept nowhere. */
export function RecoveryCodes({ codes, onContinue }: { codes: string[]; onContinue: () => void }) {
  const { t } = useTranslation()
  const copy = useCopy()
  const [saved, setSaved] = useState(false)
  const text = `${codes.join('\n')}\n`

  function download() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    link.download = `${t('admin.account.codes.file')}.txt`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <AdminPage title={t('admin.account.codes.title')} intro={t('admin.account.codes.intro')} takesFocus>
      <div className={styles.codesPage}>
        <ol className={styles.codes}>
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ol>
        <div className={styles.buttons}>
          <Button
            variant="secondary"
            onClick={() =>
              void copy(text, { done: t('admin.account.codes.copied'), failed: t('admin.account.codes.notCopied') })
            }
          >
            {t('admin.account.codes.copy')}
          </Button>
          <Button variant="secondary" icon={<ExportIcon />} onClick={download}>
            {t('admin.account.codes.download')}
          </Button>
        </div>
        <Checkbox
          label={t('admin.account.codes.saved')}
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />
        <Button fullWidth disabled={!saved} onClick={onContinue}>
          {t('admin.account.codes.continue')}
        </Button>
      </div>
    </AdminPage>
  )
}
