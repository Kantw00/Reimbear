import { useState } from 'react'
import { Avatar, Button, EmptyState, Stamp } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import * as icons from '../../icons/index.ts'
import styles from './IdentitySections.module.css'
import { Example, Section } from './Section.tsx'

// The person of the samples.
const MEMBER = 'Mia Keller'

function SampleStamp({ again }: { again: string }) {
  const [landings, setLandings] = useState(1)
  return (
    <div className={styles.stamp}>
      {/* A new key makes a new stamp, which lands again. */}
      <Stamp key={landings} />
      <Button variant="secondary" onClick={() => setLandings(landings + 1)}>
        {again}
      </Button>
    </div>
  )
}

export function IdentitySections() {
  const { t } = useTranslation()
  return (
    <>
      <Section name="Avatar">
        <Example label={t('gallery.state.small')}>
          <Avatar name={MEMBER} size="small" />
        </Example>
        <Example label={t('gallery.state.default')}>
          <Avatar name={MEMBER} />
        </Example>
        <Example label={t('gallery.state.large')}>
          <Avatar name={MEMBER} size="large" />
        </Example>
        <Example label={t('gallery.state.besideName')}>
          <p className={styles.person}>
            <Avatar name={MEMBER} decorative />
            {MEMBER}
          </p>
        </Example>
      </Section>

      <Section name="EmptyState">
        <Example label={t('gallery.emptyState.empty')} wide stretch>
          <EmptyState
            titleLevel={3}
            title={t('gallery.sample.noMembersTitle')}
            action={<Button>{t('gallery.sample.inviteMember')}</Button>}
          >
            {t('gallery.sample.noMembersText')}
          </EmptyState>
        </Example>
        <Example label={t('gallery.emptyState.approved')} wide stretch>
          <EmptyState
            illustration="approved"
            titleLevel={3}
            title={t('gallery.sample.ssoWorksTitle')}
            action={<Button>{t('gallery.sample.viewSettings')}</Button>}
          >
            {t('gallery.sample.ssoWorksText')}
          </EmptyState>
        </Example>
        <Example label={t('gallery.emptyState.error')} wide stretch>
          <EmptyState
            illustration="error"
            titleLevel={3}
            title={t('gallery.sample.fileTooLargeTitle')}
            action={<Button>{t('gallery.sample.chooseAnotherFile')}</Button>}
          >
            {t('gallery.sample.fileTooLargeText')}
          </EmptyState>
        </Example>
        <Example label={t('gallery.emptyState.offline')} wide stretch>
          <EmptyState
            illustration="offline"
            titleLevel={3}
            title={t('gallery.sample.offlineTitle')}
            action={<Button>{t('gallery.sample.tryAgain')}</Button>}
          >
            {t('gallery.sample.offlineText')}
          </EmptyState>
        </Example>
        <Example label={t('gallery.state.withoutBear')} stretch>
          <EmptyState
            illustration={null}
            titleLevel={3}
            title={t('gallery.sample.noMembersTitle')}
            action={<Button>{t('gallery.sample.inviteMember')}</Button>}
          >
            {t('gallery.sample.noMembersText')}
          </EmptyState>
        </Example>
      </Section>

      <Section name="Stamp">
        <Example label={t('gallery.state.default')}>
          <SampleStamp again={t('gallery.sample.stampAgain')} />
        </Example>
      </Section>

      <Section name="Icons">
        <Example label={t('gallery.state.default')} wide stretch>
          <ul className={styles.icons}>
            {Object.entries(icons).map(([name, Icon]) => (
              <li key={name} className={styles.icon}>
                <Icon size={32} />
                {name.replace(/Icon$/, '')}
              </li>
            ))}
          </ul>
        </Example>
      </Section>
    </>
  )
}
