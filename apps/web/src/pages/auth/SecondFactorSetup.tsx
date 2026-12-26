import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { codeOf } from '../../api/errors.ts'
import { useSession } from '../../api/session.tsx'
import { Alert, Button, QrCode, Spinner } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AppCodeForm } from './AppCodeForm.tsx'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { OtherAccount } from './OtherAccount.tsx'
import { RecoveryCodes } from './RecoveryCodes.tsx'
import { type Refusal, refusalOf, useRefusalText } from './refusals.ts'

/** The second factor was set up elsewhere, such as in another tab. The session is no longer what this page thinks. */
const OUT_OF_DATE = ['PASSWORD_SESSION_REQUIRED', 'SECOND_FACTOR_ALREADY_SET']

/** The setting up of the second factor, for an account that has none. */
export function SecondFactorSetup() {
  const { t } = useTranslation()
  const { refresh } = useSession()
  const refusalText = useRefusalText()
  const [secret, setSecret] = useState<{ uri: string; secret: string } | null>(null)
  /** How many secrets were made here. Each one spoils the one before it. */
  const [made, setMade] = useState(0)
  const [renewing, setRenewing] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)

  const followSession = useCallback(
    async (error: unknown) => {
      if (OUT_OF_DATE.includes(codeOf(error))) await refresh()
    },
    [refresh],
  )

  const ask = useCallback(async () => {
    setRefusal(null)
    const { data, error } = await api.POST('/api/second-factor/setup')
    if (data) {
      setSecret(data)
      setMade((count) => count + 1)
      return
    }
    await followSession(error)
    setRefusal(refusalOf(error))
  }, [followSession])

  // Each question makes a new secret and spoils the last one, so an effect that runs twice asks once.
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    void ask()
  }, [ask])

  async function renew() {
    setRenewing(true)
    await ask()
    setRenewing(false)
  }

  if (recoveryCodes) {
    return (
      <AuthScreen view="codes" title={t('auth.recoveryCodes.title')} intro={t('auth.recoveryCodes.intro')}>
        {/* The session is complete already. Once it is told so, the guard leads away from the codes. */}
        <RecoveryCodes codes={recoveryCodes} onContinue={refresh} />
      </AuthScreen>
    )
  }

  let content = <Spinner />
  if (refusal) {
    content = (
      <>
        <Alert kind="danger">{refusalText(refusal)}</Alert>
        <Button fullWidth onClick={() => void ask()}>
          {t('unreachable.action')}
        </Button>
      </>
    )
  } else if (secret) {
    content = (
      <ol className={styles.steps}>
        <li>
          <p className={styles.step}>{t('auth.secondFactorSetup.open')}</p>
          <p>{t('auth.secondFactorSetup.openHint')}</p>
        </li>
        <li>
          <p className={styles.step}>{t('auth.secondFactorSetup.scan')}</p>
          {made > 1 && <Alert>{t('auth.secondFactorSetup.renewed')}</Alert>}
          <div className={styles.scan}>
            <QrCode value={secret.uri} label={t('auth.secondFactorSetup.qrCode')} />
            <p>
              {t('auth.secondFactorSetup.key')}
              <code className={styles.secret}>{secret.secret}</code>
            </p>
          </div>
        </li>
        <li>
          <p className={styles.step}>{t('auth.secondFactorSetup.type')}</p>
          <AppCodeForm
            key={secret.secret}
            hideLabel
            wrongCode={t('auth.secondFactorSetup.wrongCode')}
            // Another tab, or this page before a reload, may have made a newer secret than the one in the app.
            afterWrongCode={
              <div className={styles.actions}>
                <p>{t('auth.secondFactorSetup.outOfDate')}</p>
                <Button variant="secondary" fullWidth loading={renewing} onClick={() => void renew()}>
                  {t('auth.secondFactorSetup.renew')}
                </Button>
              </div>
            }
            send={async (code) => {
              const { data, error } = await api.POST('/api/second-factor/confirm', { body: { code } })
              if (data) setRecoveryCodes(data.recoveryCodes)
              else await followSession(error)
              return error
            }}
          />
        </li>
      </ol>
    )
  }
  return (
    <AuthScreen
      view={`secret-${Math.max(made, 1)}`}
      title={t('auth.secondFactorSetup.title')}
      intro={t('auth.secondFactorSetup.intro')}
    >
      {content}
      <OtherAccount />
    </AuthScreen>
  )
}
