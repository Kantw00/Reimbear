import { Select } from '../components/Select/Select.tsx'
import { chooseLanguage, isLanguage, LANGUAGES, useTranslation } from './index.ts'

type LanguageSwitchProps = {
  /** Keeps the label for screen readers only, where the place of the switch says what it is. */
  hideLabel?: boolean
  className?: string | undefined
}

/** The choice of the interface language. Each language is listed under the name it gives itself. */
export function LanguageSwitch({ hideLabel, className }: LanguageSwitchProps) {
  const { t, i18n } = useTranslation()
  return (
    <Select
      label={t('language.label')}
      hideLabel={hideLabel}
      className={className}
      value={i18n.language}
      onChange={(event) => {
        if (isLanguage(event.target.value)) void chooseLanguage(event.target.value)
      }}
    >
      {Object.entries(LANGUAGES).map(([language, name]) => (
        <option key={language} value={language} lang={language}>
          {name}
        </option>
      ))}
    </Select>
  )
}
