import { Alert, Badge, Skeleton, Spinner } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { ApproveIcon, ReceiptIcon, WaitingIcon, WarningIcon } from '../../icons/index.ts'
import styles from './FeedbackSections.module.css'
import { Example, Section } from './Section.tsx'

// The person of the sample messages.
const MEMBER = 'Luc Morel'

export function FeedbackSections() {
  const { t } = useTranslation()
  return (
    <>
      <Section name="Alert">
        <Example label={t('alert.info')} stretch>
          <Alert>{t('gallery.sample.ssoInfo')}</Alert>
        </Example>
        <Example label={t('alert.success')} stretch>
          <Alert kind="success" title={t('gallery.sample.invitationSentTitle')}>
            {t('gallery.sample.invitationSent', { name: MEMBER })}
          </Alert>
        </Example>
        <Example label={t('alert.warning')} stretch>
          <Alert kind="warning">{t('gallery.sample.invitationExpires', { name: MEMBER })}</Alert>
        </Example>
        <Example label={t('alert.danger')} stretch>
          <Alert kind="danger" title={t('gallery.sample.invitationFailedTitle')}>
            {t('gallery.sample.invitationFailed')}
          </Alert>
        </Example>
      </Section>

      <Section name="Badge">
        <Example label={t('gallery.state.default')}>
          <div className={styles.row}>
            <Badge>{t('gallery.sample.statusDraft')}</Badge>
            <Badge tone="accent">{t('gallery.sample.statusReviewing')}</Badge>
            <Badge tone="success">{t('gallery.sample.statusReady')}</Badge>
            <Badge tone="warning">{t('gallery.sample.statusToCheck')}</Badge>
            <Badge tone="danger">{t('gallery.sample.statusMissingReceipt')}</Badge>
          </div>
        </Example>
        <Example label={t('gallery.state.withIcon')}>
          <div className={styles.row}>
            <Badge tone="accent" icon={<WaitingIcon />}>
              {t('gallery.sample.statusReviewing')}
            </Badge>
            <Badge tone="success" icon={<ApproveIcon />}>
              {t('gallery.sample.statusReady')}
            </Badge>
            <Badge tone="warning" icon={<WarningIcon />}>
              {t('gallery.sample.statusToCheck')}
            </Badge>
            <Badge tone="danger" icon={<ReceiptIcon />}>
              {t('gallery.sample.statusMissingReceipt')}
            </Badge>
          </div>
        </Example>
      </Section>

      <Section name="Spinner">
        <Example label={t('gallery.state.default')}>
          <Spinner />
        </Example>
        <Example label={t('gallery.state.large')}>
          <Spinner size={44} label={t('gallery.sample.loadingMembers')} />
        </Example>
        <Example label={t('gallery.state.besideText')}>
          <p className={styles.saving}>
            <Spinner decorative size={20} />
            {t('gallery.sample.saving')}
          </p>
        </Example>
      </Section>

      <Section name="Skeleton">
        <Example label={t('gallery.state.paragraph')} stretch>
          <Skeleton lines={3} />
        </Example>
        <Example label={t('gallery.state.block')} stretch>
          <Skeleton shape="block" />
        </Example>
        <Example label={t('gallery.state.circle')} stretch>
          <div className={styles.member}>
            <Skeleton shape="circle" />
            <Skeleton lines={2} />
          </div>
        </Example>
      </Section>
    </>
  )
}
