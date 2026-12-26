import { type ReactNode, useState } from 'react'
import { api } from '../../../api/client.ts'
import { Alert, Badge } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionDialog, RowAction } from '../actions.tsx'
import styles from '../admin.module.css'
import type { Certificate, Provider } from '../types.ts'
import { useCompanyFormats } from '../useFormats.ts'
import sso from './sso.module.css'

const DAY = 86_400_000
/** From how many days before its end a certificate is a warning. */
const SOON = 30

/** The days that are left, the last one counted: 0 or less for a certificate that has expired. */
const daysLeft = ({ expiresAt }: Certificate) => Math.ceil((Date.parse(expiresAt) - Date.now()) / DAY)

/** The certificates that a provider signs with, each with the day it ends. */
function CertificateList({
  certificates,
  dayOf,
  action,
}: {
  certificates: Certificate[]
  dayOf: (moment: string) => string
  action?: (certificate: Certificate) => ReactNode
}) {
  const { t } = useTranslation()

  function badge(days: number) {
    if (days > SOON) return null
    if (days <= 0) return <Badge tone="danger">{t('admin.ssoSettings.certificates.expired')}</Badge>
    return <Badge tone="warning">{t('admin.ssoSettings.certificates.daysLeft', { count: days })}</Badge>
  }

  return (
    <ul className={sso.certificates}>
      {certificates.map((certificate) => (
        <li key={certificate.id} className={sso.certificate}>
          <div className={sso.certificateLine}>
            <span className={sso.subject} title={certificate.subject}>
              {certificate.subject}
            </span>
            <span className={styles.small}>
              {t('admin.ssoSettings.certificates.expires', { date: dayOf(certificate.expiresAt) })}
            </span>
            {badge(daysLeft(certificate))}
          </div>
          {action?.(certificate)}
        </li>
      ))}
    </ul>
  )
}

/** The certificates of a provider, and what to do about one that ends soon. */
export function Certificates({
  provider: { name },
  certificates,
}: {
  provider: Provider
  certificates: Certificate[]
}) {
  const { t } = useTranslation()
  const formats = useCompanyFormats()
  const isAlone = certificates.length === 1
  return (
    <div className={sso.part}>
      <span className={sso.partTitle}>{t(`admin.ssoSettings.certificates.${isAlone ? 'one' : 'several'}`)}</span>
      <CertificateList certificates={certificates} dayOf={formats.day} />
      {certificates
        .filter((certificate) => daysLeft(certificate) <= SOON)
        .map((certificate) => {
          const { id, subject, expiresAt } = certificate
          const count = daysLeft(certificate)
          return (
            <Alert
              key={id}
              kind="warning"
              title={
                count > 0
                  ? t('admin.ssoSettings.certificates.warning', { subject, count })
                  : t('admin.ssoSettings.certificates.warningExpired', { subject })
              }
            >
              {t(`admin.ssoSettings.certificates.${isAlone ? 'replace' : 'switchOver'}`, {
                name,
                date: formats.day(expiresAt),
              })}
            </Alert>
          )
        })}
    </div>
  )
}

type CurrentCertificatesProps = {
  provider: Provider
  certificates: Certificate[]
  onRemoved: () => unknown
}

/** The certificates of a provider that is being edited. All but the last one can be taken away. */
export function CurrentCertificates({ provider, certificates, onRemoved }: CurrentCertificatesProps) {
  const { t } = useTranslation()
  const formats = useCompanyFormats()
  const [removing, setRemoving] = useState<Certificate | null>(null)
  const close = () => setRemoving(null)
  const describe = ({ subject, expiresAt }: Certificate) => ({ subject, date: formats.day(expiresAt) })

  const remove = (certificate: Certificate) => (
    <RowAction
      aria-label={t('admin.ssoSettings.certificates.removeSubject', describe(certificate))}
      onClick={() => setRemoving(certificate)}
    >
      {t('admin.ssoSettings.remove')}
    </RowAction>
  )

  return (
    <fieldset className={sso.current}>
      <legend>{t('admin.ssoSettings.certificates.current')}</legend>
      <p className={styles.small}>{t('admin.ssoSettings.certificates.currentHint')}</p>
      <CertificateList
        certificates={certificates}
        dayOf={formats.day}
        {...(certificates.length > 1 && { action: remove })}
      />
      {removing && (
        <ActionDialog
          title={t('admin.ssoSettings.certificateDialog.title')}
          description={t('admin.ssoSettings.certificateDialog.text', { ...describe(removing), name: provider.name })}
          action={t('admin.ssoSettings.remove')}
          danger
          send={() =>
            api.DELETE('/api/sso/providers/{id}/certificates/{certificateId}', {
              params: { path: { id: provider.id, certificateId: removing.id } },
            })
          }
          onClose={close}
          onDone={() => {
            close()
            onRemoved()
          }}
        />
      )}
    </fieldset>
  )
}
