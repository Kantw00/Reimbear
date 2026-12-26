import { Button } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { ExportIcon } from '../../icons/index.ts'
import { Example, Section } from './Section.tsx'

export function ButtonSection() {
  const { t } = useTranslation()
  return (
    <Section name="Button">
      <Example label={t('gallery.kind.primary')}>
        <Button>{t('gallery.sample.signIn')}</Button>
      </Example>
      <Example label={t('gallery.kind.secondary')}>
        <Button variant="secondary">{t('gallery.sample.cancel')}</Button>
      </Example>
      <Example label={t('gallery.kind.quiet')}>
        <Button variant="quiet">{t('gallery.sample.skip')}</Button>
      </Example>
      <Example label={t('gallery.kind.danger')}>
        <Button variant="danger">{t('gallery.sample.removeMember')}</Button>
      </Example>
      <Example label={t('gallery.state.withIcon')}>
        <Button variant="secondary" icon={<ExportIcon />}>
          {t('gallery.sample.exportLog')}
        </Button>
      </Example>
      <Example label={t('gallery.state.disabled')}>
        <Button disabled>{t('gallery.sample.signIn')}</Button>
        <Button variant="secondary" disabled>
          {t('gallery.sample.cancel')}
        </Button>
      </Example>
      <Example label={t('gallery.state.loading')}>
        <Button loading>{t('gallery.sample.signIn')}</Button>
        <Button variant="secondary" loading>
          {t('gallery.sample.cancel')}
        </Button>
      </Example>
      <Example label={t('gallery.state.fullWidth')} stretch>
        <Button fullWidth>{t('gallery.sample.createCompany')}</Button>
      </Example>
    </Section>
  )
}
