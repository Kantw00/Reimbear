import { useTranslation } from '../../i18n/index.ts'
import styles from './LayoutSections.module.css'
import { Example, Section } from './Section.tsx'

/**
 * One state of a layout, shown as the page it is: once at the width of a phone, once at the width the gallery has.
 * A layout answers to the width of its window, so each view is a window of its own.
 */
function Views({ name, state, address }: { name: string; state: string; address: string }) {
  const { t } = useTranslation()
  const phone = t('gallery.state.phone')
  const wide = t('gallery.state.fullWidth')
  return (
    <>
      <Example label={`${state}, ${wide}`} wide stretch>
        <iframe className={styles.wide} src={address} title={`${name}: ${state}, ${wide}`} />
        <a href={address} className={styles.open}>
          {t('gallery.sample.openPage')}
        </a>
      </Example>
      <Example label={`${state}, ${phone}`} wide>
        <iframe className={styles.phone} src={address} title={`${name}: ${state}, ${phone}`} />
      </Example>
    </>
  )
}

export function LayoutSections() {
  const { t } = useTranslation()
  return (
    <>
      <Section name="AuthLayout" stacked>
        <Views name="AuthLayout" state={t('gallery.state.default')} address="/dev/layouts/auth" />
        <Views name="AuthLayout" state={t('gallery.state.afterSuccess')} address="/dev/layouts/auth?stamped" />
      </Section>
      <Section name="AppShell" stacked>
        <Views name="AppShell" state={t('gallery.state.default')} address="/dev/layouts/app/members" />
        <Views name="AppShell" state={t('gallery.state.emptyPage')} address="/dev/layouts/app/activity" />
      </Section>
    </>
  )
}
