import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { PATHS } from '../../../app/paths.ts'
import { Alert, Switch, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionDialog } from '../actions.tsx'
import styles from '../admin.module.css'
import type { Member } from '../types.ts'
import { useFormats } from '../useFormats.ts'
import sso from './sso.module.css'

type RequireRuleProps = {
  /** Whether a provider that is enabled and tested has a verified domain. */
  ready: boolean
  members: Member[]
}

/** The rule that everyone uses single sign-on, and who can still get in when it fails. */
export function RequireRule({ ready, members }: RequireRuleProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const formats = useFormats()
  const { current, review } = useCompany()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const company = current?.name ?? ''
  const required = current?.ssoRequired ?? false
  const names = members.filter(({ emergencyAccess }) => emergencyAccess).map(({ name }) => name)

  /** To lift the rule closes nothing to anybody, so it is done at once. */
  async function lift() {
    if (busy) return
    setBusy(true)
    setCode(null)
    const { error } = await api.PATCH('/api/companies/current', { body: { ssoRequired: false } })
    if (!error) await review()
    setBusy(false)
    if (error) return setCode(codeOf(error))
    toast.show({ kind: 'success', message: t('admin.ssoSettings.rule.off') })
  }

  async function applied() {
    setAsking(false)
    toast.show({ kind: 'success', message: t('admin.ssoSettings.rule.on') })
    await review()
  }

  return (
    <div className={sso.rule}>
      <Switch
        label={t('admin.ssoSettings.rule.label')}
        hint={ready || required ? t('admin.ssoSettings.rule.hint', { company }) : t('admin.ssoSettings.rule.notReady')}
        // A rule that applies can always be lifted.
        disabled={!ready && !required}
        checked={required}
        onChange={(event) => (event.target.checked ? setAsking(true) : void lift())}
      />
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      <p className={styles.muted}>
        {names.length === 0
          ? t('admin.ssoSettings.rule.nobody', { company })
          : t('admin.ssoSettings.rule.emergency', { company, names: formats.names(names) })}{' '}
        <Link to={PATHS.members}>{t('admin.ssoSettings.rule.members')}</Link>
      </p>
      {asking && (
        <RequireDialog company={company} members={members} onDone={applied} onClose={() => setAsking(false)} />
      )}
    </div>
  )
}

type RequireDialogProps = { company: string; members: Member[]; onDone: () => unknown; onClose: () => void }

/** Asks before the rule applies: it can close the company to the very person who sets it, who then cannot lift it. */
function RequireDialog({ company, members, onDone, onClose }: RequireDialogProps) {
  const { t } = useTranslation()
  const formats = useFormats()
  const { user, ssoCompanyId } = useSession()
  const keepers = members.filter(({ emergencyAccess }) => emergencyAccess)
  const hasPasswordSession = ssoCompanyId === null
  const isKeeper = keepers.some(({ userId }) => userId === user?.id)
  return (
    <ActionDialog
      title={t('admin.ssoSettings.rule.dialog.title', { company })}
      description={t('admin.ssoSettings.rule.dialog.text', { company })}
      action={t('admin.ssoSettings.rule.dialog.action')}
      send={() => api.PATCH('/api/companies/current', { body: { ssoRequired: true } })}
      onDone={onDone}
      onClose={onClose}
    >
      <p>
        {keepers.length === 0
          ? t('admin.ssoSettings.rule.dialog.nobody')
          : t('admin.ssoSettings.rule.dialog.keepers', { names: formats.names(keepers.map(({ name }) => name)) })}
      </p>
      {hasPasswordSession && (
        <Alert kind="warning" title={t(`admin.ssoSettings.rule.dialog.${isKeeper ? 'keeperTitle' : 'youTitle'}`)}>
          {t(`admin.ssoSettings.rule.dialog.${isKeeper ? 'keeperText' : 'youText'}`, { company })}
        </Alert>
      )}
    </ActionDialog>
  )
}
