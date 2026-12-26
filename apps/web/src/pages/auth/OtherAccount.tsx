import { useState } from 'react'
import { api } from '../../api/client.ts'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { useSession } from '../../api/session.tsx'
import { Button, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './auth.module.css'

/** The way out for someone who cannot finish this sign-in, or who typed the password of another account. */
export function OtherAccount() {
  const { t } = useTranslation()
  const { refresh } = useSession()
  const toast = useToast()
  const errorText = useErrorText()
  const [leaving, setLeaving] = useState(false)

  async function leave() {
    setLeaving(true)
    const { error } = await api.POST('/api/session/sign-out')
    // A session that was already over is what the person asked for. The guard then leads to sign-in.
    if (!error || codeOf(error) === 'UNAUTHENTICATED') await refresh()
    else toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
    setLeaving(false)
  }

  return (
    <Button variant="quiet" className={styles.swap} loading={leaving} onClick={() => void leave()}>
      {t('auth.otherAccount')}
    </Button>
  )
}
