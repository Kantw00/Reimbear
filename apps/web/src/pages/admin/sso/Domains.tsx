import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Badge, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionButton, ActionDialog, RowAction } from '../actions.tsx'
import styles from '../admin.module.css'
import type { Domain, Provider } from '../types.ts'
import sso from './sso.module.css'
import { Values } from './Values.tsx'

type DomainsProps = { provider: Provider; reload: () => Promise<void> }

/** The domains whose people may sign in through a provider. */
export function Domains({ provider, reload }: DomainsProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const [open, setOpen] = useState<Domain | 'add' | null>(null)
  const { id, name, domains } = provider
  const close = () => setOpen(null)

  function done(message: string) {
    close()
    toast.show({ kind: 'success', message })
    void reload()
  }

  return (
    <div className={sso.part}>
      <div className={sso.line}>
        <span className={sso.partTitle}>{t('admin.ssoSettings.domains.title')}</span>
        <RowAction aria-label={t('admin.ssoSettings.domains.addTo', { name })} onClick={() => setOpen('add')}>
          {t('admin.ssoSettings.domains.add')}
        </RowAction>
      </div>
      {domains.length === 0 && <p className={styles.muted}>{t('admin.ssoSettings.domains.none', { name })}</p>}
      {domains.map((domain) => (
        <DomainPart key={domain.id} providerId={id} domain={domain} onDone={done} onRemove={() => setOpen(domain)} />
      ))}
      {open === 'add' && (
        <AddDomainDialog
          providerId={id}
          onClose={close}
          onDone={(domain) => done(t('admin.ssoSettings.domainDialog.done', { domain }))}
        />
      )}
      {open !== null && open !== 'add' && (
        <ActionDialog
          title={t('admin.ssoSettings.removeDomainDialog.title', { domain: open.domain })}
          description={
            open.verified
              ? t('admin.ssoSettings.removeDomainDialog.text', { domain: open.domain, name })
              : t('admin.ssoSettings.removeDomainDialog.textNotVerified', { name })
          }
          action={t('admin.ssoSettings.remove')}
          danger
          send={() =>
            api.DELETE('/api/sso/providers/{id}/domains/{domainId}', { params: { path: { id, domainId: open.id } } })
          }
          onClose={close}
          onDone={() => done(t('admin.ssoSettings.removeDomainDialog.done', { domain: open.domain }))}
        />
      )}
    </div>
  )
}

type DomainPartProps = {
  providerId: string
  domain: Domain
  onDone: (message: string) => void
  onRemove: () => void
}

/** One domain and, until it is verified, the DNS record that proves whose it is. */
function DomainPart({ providerId, domain: { domain, verified, record }, onDone, onRemove }: DomainPartProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [code, setCode] = useState<string | null>(null)

  function check() {
    setCode(null)
    return api.POST('/api/sso/providers/{id}/verify-domain', { params: { path: { id: providerId } }, body: { domain } })
  }

  return (
    <div className={sso.domain}>
      <div className={sso.line}>
        <span className={sso.breakable}>{domain}</span>
        {verified ? (
          <Badge tone="success">{t('admin.ssoSettings.domains.verified')}</Badge>
        ) : (
          <Badge tone="warning">{t('admin.ssoSettings.domains.notVerified')}</Badge>
        )}
        <RowAction aria-label={t('admin.ssoSettings.removeName', { name: domain })} onClick={onRemove}>
          {t('admin.ssoSettings.remove')}
        </RowAction>
      </div>
      {!verified && (
        <>
          <p>{t('admin.ssoSettings.domains.record')}</p>
          <Values
            values={[
              [t('admin.ssoSettings.domains.recordName'), record.name],
              [t('admin.ssoSettings.domains.recordValue'), record.value],
            ]}
          />
          {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
          <div className={styles.buttons}>
            <ActionButton
              variant="secondary"
              aria-label={t('admin.ssoSettings.domains.checkName', { domain })}
              send={check}
              onRefused={setCode}
              onDone={() => onDone(t('admin.ssoSettings.domains.verifiedDone', { domain }))}
            >
              {t('admin.ssoSettings.domains.check')}
            </ActionButton>
          </div>
        </>
      )}
    </div>
  )
}

type AddDomainDialogProps = { providerId: string; onDone: (domain: string) => void; onClose: () => void }

function AddDomainDialog({ providerId, onDone, onClose }: AddDomainDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [domain, setDomain] = useState('')
  const [error, setError] = useState<string>()
  const typed = domain.trim()

  function send() {
    setError(typed === '' ? t('admin.fillIn') : undefined)
    if (typed === '') return null
    return api.POST('/api/sso/providers/{id}/domains', {
      params: { path: { id: providerId } },
      body: { domain: typed },
    })
  }

  function onRefused(refusal: unknown): boolean {
    const code = codeOf(refusal)
    if (code === 'DOMAIN_INVALID') setError(errorText(code))
    return code === 'DOMAIN_INVALID'
  }

  return (
    <ActionDialog
      title={t('admin.ssoSettings.domainDialog.title')}
      description={t('admin.ssoSettings.domainDialog.text')}
      action={t('admin.ssoSettings.domainDialog.action')}
      send={send}
      onRefused={onRefused}
      onDone={(added) => onDone(added?.domain ?? typed)}
      onClose={onClose}
    >
      <TextField
        label={t('admin.ssoSettings.domainDialog.domain')}
        hint={t('admin.ssoSettings.domainDialog.hint')}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={domain}
        onChange={(event) => setDomain(event.target.value)}
        error={error}
      />
    </ActionDialog>
  )
}
