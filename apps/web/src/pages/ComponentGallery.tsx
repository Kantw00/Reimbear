import { useTranslation } from '../i18n/index.ts'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { ThemeSwitch } from '../theme/ThemeSwitch.tsx'
import styles from './ComponentGallery.module.css'
import { ButtonSection } from './gallery/ButtonSection.tsx'
import { CardSection } from './gallery/CardSection.tsx'
import { ChoiceSections } from './gallery/ChoiceSections.tsx'
import { DataSections } from './gallery/DataSections.tsx'
import { FeedbackSections } from './gallery/FeedbackSections.tsx'
import { FieldSections } from './gallery/FieldSections.tsx'
import { IdentitySections } from './gallery/IdentitySections.tsx'
import { LayoutSections } from './gallery/LayoutSections.tsx'
import { OverlaySections } from './gallery/OverlaySections.tsx'

/**
 * Every component and both layouts in each of their states: the reference for visual review, in the four languages
 * and in both modes. Development builds only. It needs a ToastProvider above it.
 */
export function ComponentGallery() {
  const { t } = useTranslation()
  return (
    <>
      <title>{t('common.documentTitle', { page: t('gallery.title') })}</title>
      <header className={styles.header}>
        <div className={styles.headerContent}>
          <div className={styles.intro}>
            <h1>{t('gallery.title')}</h1>
            <p>{t('gallery.intro')}</p>
          </div>
          <div className={styles.controls}>
            <LanguageSwitch className={styles.language} />
            <ThemeSwitch />
          </div>
        </div>
      </header>
      <main className={styles.sections}>
        <ButtonSection />
        <FieldSections />
        <ChoiceSections />
        <FeedbackSections />
        <CardSection />
        <DataSections />
        <OverlaySections />
        <IdentitySections />
        <LayoutSections />
      </main>
    </>
  )
}
