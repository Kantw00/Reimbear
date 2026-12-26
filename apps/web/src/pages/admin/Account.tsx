import { useId, useState } from 'react'
import { api } from '../../api/client.ts'
import { useSession } from '../../api/session.tsx'
import { Alert, Button, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { LanguageSwitch } from '../../i18n/LanguageSwitch.tsx'
import { ThemeSwitch } from '../../theme/ThemeSwitch.tsx'
import { AboutReimbear } from '../about/AboutReimbear.tsx'
import { AdminPage, Setting } from './AdminPage.tsx'
import { Absence } from './account/Absence.tsx'
import { BankAccount } from './account/BankAccount.tsx'
import { NameForm } from './account/NameForm.tsx'
import { NoticePreferences } from './account/NoticePreferences.tsx'
import { ConfirmedDialog, PasswordDialog } from './account/PasswordDialogs.tsx'
import { RecoveryCodes } from './account/RecoveryCodes.tsx'
import { Sessions } from './account/Sessions.tsx'
import styles from './admin.module.css'
import { OwnData } from './privacy/OwnData.tsx'
import { useAnswer } from './useAnswer.ts'

const loadSessions = () => api.GET('/api/account/sessions')

/** What a person sets for themselves. */
export function Account() {
  const { t } = useTranslation()
  const toast = useToast()
  const { user, ssoCompanyId, refresh } = useSession()
  const sessions = useAnswer(loadSessions)
  const [open, setOpen] = useState<'password' | 'codes' | 'start-over' | null>(null)
  const [codes, setCodes] = useState<string[] | 'saved' | null>(null)
  const aboutTitle = useId()
  const close = () => setOpen(null)
  if (user === null) return null
  if (Array.isArray(codes)) return <RecoveryCodes codes={codes} onContinue={() => setCodes('saved')} />

  const isManaged = ssoCompanyId !== null

  return (
    <AdminPage title={t('admin.account.title')} takesFocus={codes === 'saved'}>
      {isManaged && <Alert>{t('admin.account.managed')}</Alert>}
      <div className={styles.settings}>
        <Setting
          title={t('admin.account.profile')}
          text={isManaged ? t('admin.account.profileManaged') : t('admin.account.profileText', { email: user.email })}
        >
          {isManaged ? (
            <dl className={styles.facts}>
              <dt>{t('admin.account.nameShown')}</dt>
              <dd>{user.name}</dd>
              <dt>{t('admin.account.email')}</dt>
              <dd>{user.email}</dd>
            </dl>
          ) : (
            <NameForm name={user.name} />
          )}
        </Setting>
        <Setting title={t('admin.account.language')} text={t('admin.account.languageText')}>
          <LanguageSwitch />
        </Setting>
        <Setting title={t('admin.account.appearance')} text={t('admin.account.appearanceText')}>
          <ThemeSwitch />
        </Setting>
        {!isManaged && (
          <>
            <Setting title={t('admin.account.password')} text={t('admin.account.passwordText')}>
              <Button variant="secondary" onClick={() => setOpen('password')}>
                {t('admin.account.changePassword')}
              </Button>
            </Setting>
            <Setting title={t('admin.account.secondFactor')} text={t('admin.account.secondFactorText')}>
              <div className={styles.buttons}>
                <Button variant="secondary" onClick={() => setOpen('codes')}>
                  {t('admin.account.newCodes')}
                </Button>
                <Button variant="secondary" onClick={() => setOpen('start-over')}>
                  {t('admin.account.startOver')}
                </Button>
              </div>
            </Setting>
          </>
        )}
        <OwnData />
      </div>
      <BankAccount />
      <Absence />
      <NoticePreferences />
      <Sessions answer={sessions} />
      <section className={styles.section} aria-labelledby={aboutTitle}>
        <h2 id={aboutTitle} className={styles.sectionTitle}>
          {t('about.title')}
        </h2>
        <AboutReimbear />
      </section>
      {open === 'password' && (
        <PasswordDialog
          onClose={close}
          onDone={() => {
            close()
            toast.show({ kind: 'success', message: t('admin.account.passwordDialog.done') })
            void sessions.reload()
          }}
        />
      )}
      {open === 'codes' && (
        <ConfirmedDialog
          title={t('admin.account.newCodes')}
          description={t('admin.account.codesDialog.text')}
          action={t('admin.account.codesDialog.action')}
          send={(password) => api.POST('/api/account/recovery-codes', { body: { password } })}
          onClose={close}
          onDone={(data) => {
            close()
            setCodes(data?.recoveryCodes ?? null)
          }}
        />
      )}
      {open === 'start-over' && (
        <ConfirmedDialog
          title={t('admin.account.startOverDialog.title')}
          description={t('admin.account.startOverDialog.text')}
          action={t('admin.account.startOverDialog.action')}
          send={(password) => api.POST('/api/account/second-factor/reset', { body: { password } })}
          onClose={close}
          // The session owes a second factor again: the guard leads to its setup.
          onDone={refresh}
        />
      )}
    </AdminPage>
  )
}
