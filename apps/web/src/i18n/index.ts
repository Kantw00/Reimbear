import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { readPreference, writePreference } from '../preferences.ts'
import de from './de.json' with { type: 'json' }
import en from './en.json' with { type: 'json' }
import fr from './fr.json' with { type: 'json' }
import it from './it.json' with { type: 'json' }

/** The interface languages, each under the name it gives itself. */
export const LANGUAGES = { en: 'English', fr: 'Français', de: 'Deutsch', it: 'Italiano' } as const

export type Language = keyof typeof LANGUAGES

const PREFERENCE = 'reimbear.language'

/** Whether a value, for example one read from storage, is one of our languages. */
export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(LANGUAGES, value)
}

/**
 * The language to show: the one the person chose, then the first language of their browser that we have, then
 * English. A browser language such as `de-CH` counts as `de`.
 */
export function detectLanguage(remembered: string | null, browserLanguages: readonly string[]): Language {
  if (isLanguage(remembered)) return remembered
  for (const tag of browserLanguages) {
    const [language] = tag.toLowerCase().split('-')
    if (isLanguage(language)) return language
  }
  return 'en'
}

export const i18n = i18next.createInstance()

// The catalogues are part of the bundle, so the texts are ready as soon as this module is loaded.
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, fr: { translation: fr }, de: { translation: de }, it: { translation: it } },
  lng: detectLanguage(readPreference(PREFERENCE), navigator.languages),
  fallbackLng: 'en',
  supportedLngs: Object.keys(LANGUAGES),
  // React escapes what it shows.
  interpolation: { escapeValue: false },
  initAsync: false,
})

document.documentElement.lang = i18n.language
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
})

/** Shows the interface in a language and remembers the choice on this device. */
export async function chooseLanguage(language: Language): Promise<void> {
  writePreference(PREFERENCE, language)
  await i18n.changeLanguage(language)
}

export { useTranslation } from 'react-i18next'
