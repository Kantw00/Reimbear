import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { Alert, Badge, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ChevronDownIcon } from '../../../icons/index.ts'
import { ActionButton, ActionDialog, RowAction } from '../actions.tsx'
import styles from '../admin.module.css'
import type { Provider } from '../types.ts'
import { Certificates } from './certificates.tsx'
import { Domains } from './Domains.tsx'
import { leaveFor } from './leave.ts'
import sso from './sso.module.css'
import { Values } from './Values.tsx'

export const KINDS = { saml: 'SAML', oidc: 'OpenID Connect' }

type ProviderPanelProps = {
  provider: Provider
  onEdit: () => void
  reload: () => Promise<void>
}

/** A provider: its state, what can be done with it, its certificates, its domains and what the other side needs. */
export function ProviderPanel({ provider, onEdit, reload }: ProviderPanelProps) {
  const { t } = useTranslation()
  const { name, kind, enabled, tested, saml } = provider
  return (
    <article className={sso.provider}>
      <div className={sso.head}>
        <div className={sso.name}>
          <h2>{name}</h2>
          <span className={styles.muted}>{KINDS[kind]}</span>
          {enabled ? (
            <Badge tone="success">{t('admin.ssoSettings.enabled')}</Badge>
          ) : (
            <Badge>{t('admin.ssoSettings.disabled')}</Badge>
          )}
          {tested ? (
            <Badge tone="success">{t('admin.ssoSettings.tested')}</Badge>
          ) : (
            <Badge tone="warning">{t('admin.ssoSettings.notTested')}</Badge>
          )}
        </div>
        <ProviderActions provider={provider} onEdit={onEdit} reload={reload} />
      </div>
      {saml && <Certificates provider={provider} certificates={saml.certificates} />}
      <Domains provider={provider} reload={reload} />
      {/* The values are needed once: they are put away when the provider works. */}
      <details className={sso.more} open={!tested}>
        <summary>
          <ChevronDownIcon size={20} />
          {t('admin.ssoSettings.values.title')}
        </summary>
        <ProviderValues provider={provider} />
      </details>
    </article>
  )
}

function ProviderValues({ provider: { saml, oidc } }: { provider: Provider }) {
  const { t } = useTranslation()
  const values: [string, string][] = []
  if (saml) {
    values.push(
      [t('admin.ssoSettings.values.entityId'), saml.entityId],
      [t('admin.ssoSettings.values.acsUrl'), saml.acsUrl],
      [t('admin.ssoSettings.values.metadataUrl'), saml.metadataUrl],
    )
  }
  if (oidc) values.push([t('admin.ssoSettings.values.redirectUri'), oidc.redirectUri])
  return <Values values={values} />
}

function ProviderActions({ provider: { id, name, enabled, onlyWayFor }, onEdit, reload }: ProviderPanelProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const [open, setOpen] = useState<'disable' | 'delete' | null>(null)
  const params = { path: { id } }
  const close = () => setOpen(null)
  // Once the provider is off, these people were told.
  const shutsOut = enabled && onlyWayFor > 0 && (
    <Alert kind="warning">{t('admin.ssoSettings.onlyWay', { count: onlyWayFor, name })}</Alert>
  )

  function done(message: string) {
    close()
    toast.show({ kind: 'success', message })
    void reload()
  }

  return (
    <div className={sso.providerActions}>
      {/* A provider that is disabled is refused a test too. */}
      {enabled && (
        <ActionButton
          variant="quiet"
          className={styles.rowAction}
          aria-label={t('admin.ssoSettings.testName', { name })}
          send={() => api.POST('/api/sso/providers/{id}/test', { params })}
          onDone={(started) => started && leaveFor(started.url)}
        >
          {t('admin.ssoSettings.test')}
        </ActionButton>
      )}
      <RowAction aria-label={t('admin.ssoSettings.editName', { name })} onClick={onEdit}>
        {t('admin.ssoSettings.edit')}
      </RowAction>
      {enabled ? (
        <RowAction aria-label={t('admin.ssoSettings.disableName', { name })} onClick={() => setOpen('disable')}>
          {t('admin.ssoSettings.disable')}
        </RowAction>
      ) : (
        <ActionButton
          variant="quiet"
          className={styles.rowAction}
          aria-label={t('admin.ssoSettings.enableName', { name })}
          send={() => api.PATCH('/api/sso/providers/{id}', { params, body: { enabled: true } })}
          onDone={() => done(t('admin.ssoSettings.enableDone', { name }))}
        >
          {t('admin.ssoSettings.enable')}
        </ActionButton>
      )}
      <RowAction aria-label={t('admin.ssoSettings.deleteName', { name })} onClick={() => setOpen('delete')}>
        {t('admin.ssoSettings.delete')}
      </RowAction>
      {open === 'disable' && (
        <ActionDialog
          title={t('admin.ssoSettings.disableDialog.title', { name })}
          description={t('admin.ssoSettings.disableDialog.text', { name })}
          action={t('admin.ssoSettings.disable')}
          danger
          send={() => api.PATCH('/api/sso/providers/{id}', { params, body: { enabled: false } })}
          onClose={close}
          onDone={() => done(t('admin.ssoSettings.disableDialog.done', { name }))}
        >
          {shutsOut}
        </ActionDialog>
      )}
      {open === 'delete' && (
        <ActionDialog
          title={t('admin.ssoSettings.deleteDialog.title', { name })}
          description={t('admin.ssoSettings.deleteDialog.text', { name })}
          action={t('admin.ssoSettings.delete')}
          danger
          send={() => api.DELETE('/api/sso/providers/{id}', { params })}
          onClose={close}
          onDone={() => done(t('admin.ssoSettings.deleteDialog.done', { name }))}
        >
          {shutsOut}
        </ActionDialog>
      )}
    </div>
  )
}
