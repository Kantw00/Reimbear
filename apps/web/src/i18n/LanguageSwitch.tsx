import { classNames } from '../components/classNames.ts'
import { Menu } from '../components/Menu/Menu.tsx'
import { FlagIcon } from './FlagIcon.tsx'
import { chooseLanguage, isLanguage, LANGUAGES, type Language, useTranslation } from './index.ts'
import styles from './LanguageSwitch.module.css'

type LanguageMenuProps = {
  /** The name of the button for screen readers. It contains the name of the language, which the button shows. */
  label: string
  value: Language
  onChange: (language: Language) => void
  /** The `id` of the button, for a `<label>` that belongs to it. */
  id?: string | undefined
  className?: string | undefined
}

/** The list of the languages, each with its flag beside the name it gives itself. */
export function LanguageMenu({ label, value, onChange, id, className }: LanguageMenuProps) {
  return (
    <Menu
      id={id}
      className={className}
      label={label}
      button={
        <>
          <FlagIcon language={value} />
          <span lang={value}>{LANGUAGES[value]}</span>
        </>
      }
      items={Object.keys(LANGUAGES)
        .filter(isLanguage)
        .map((language) => ({
          id: language,
          label: LANGUAGES[language],
          lang: language,
          icon: <FlagIcon language={language} />,
          selected: language === value,
          onSelect: () => onChange(language),
        }))}
    />
  )
}

/** The choice of the interface language, as a pill that shows the language in use. It applies at once. */
export function LanguageSwitch({ className }: { className?: string | undefined }) {
  const { t, i18n } = useTranslation()
  const language = isLanguage(i18n.language) ? i18n.language : 'en'
  return (
    <LanguageMenu
      className={classNames(styles.switch, className)}
      label={t('language.current', { name: LANGUAGES[language] })}
      value={language}
      onChange={(chosen) => void chooseLanguage(chosen)}
    />
  )
}
