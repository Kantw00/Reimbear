import { useState } from 'react'
import { Button, Checkbox, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { ExportIcon } from '../../icons/index.ts'
import styles from './auth.module.css'

type RecoveryCodesProps = {
  codes: readonly string[]
  /** Called when the person says that they saved the codes, and goes on. */
  onContinue: () => Promise<void>
}

/** Hands a text to the browser as a file to save. */
function download(name: string, text: string) {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = address
  link.download = name
  link.click()
  // The browser reads the file after the press.
  setTimeout(() => URL.revokeObjectURL(address), 1000)
}

/** The recovery codes, which are shown this once and kept nowhere, and the way on once they are saved. */
export function RecoveryCodes({ codes, onContinue }: RecoveryCodesProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const [saved, setSaved] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const lines = codes.join('\n')

  async function copy() {
    try {
      // Without HTTPS there is no clipboard at all.
      await navigator.clipboard.writeText(lines)
      toast.show({ kind: 'success', message: t('auth.recoveryCodes.copied') })
    } catch {
      toast.show({ kind: 'warning', message: t('auth.recoveryCodes.notCopied') })
    }
  }

  async function goOn() {
    setLeaving(true)
    await onContinue()
    setLeaving(false)
  }

  return (
    <div className={styles.recovery}>
      <ol className={styles.codes}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>
      <div className={styles.save}>
        <Button variant="secondary" onClick={() => void copy()}>
          {t('auth.recoveryCodes.copy')}
        </Button>
        <Button
          variant="secondary"
          icon={<ExportIcon />}
          onClick={() => download('reimbear-recovery-codes.txt', `${t('auth.recoveryCodes.fileTitle')}\n\n${lines}\n`)}
        >
          {t('auth.recoveryCodes.download')}
        </Button>
      </div>
      <Checkbox
        label={t('auth.recoveryCodes.saved')}
        checked={saved}
        onChange={(event) => setSaved(event.target.checked)}
      />
      <Button fullWidth disabled={!saved} loading={leaving} onClick={() => void goOn()}>
        {t('auth.recoveryCodes.continue')}
      </Button>
    </div>
  )
}
