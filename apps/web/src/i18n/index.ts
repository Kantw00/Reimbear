import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { readPreference, writePreference } from '../preferences.ts'
import { numbersInTexts } from './numbers.ts'
import { replacedBy, withoutVat } from './taxWords.ts'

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

type Messages = { [key: string]: string | Messages }

/**
 * The catalogues, one file for each language and group. They are part of the bundle, so the texts are ready as soon as
 * this module is loaded. Those of the component gallery are not: `gallery.ts` adds them, in development.
 */
const files = import.meta.glob<Messages>(['./locales/*/*.json', '!./locales/*/gallery.json'], {
  eager: true,
  import: 'default',
})

/** `common.json` holds groups by their names. Each other file is the group that has its name. */
function catalogueOf(language: Language): Messages {
  const folder = `./locales/${language}/`
  const catalogue: Messages = {}
  for (const [path, messages] of Object.entries(files)) {
    if (!path.startsWith(folder)) continue
    const group = path.slice(folder.length, -'.json'.length)
    Object.assign(catalogue, group === 'common' ? messages : { [group]: messages })
  }
  return catalogue
}

/**
 * The texts of a language, and the same for a company in a country that we have no rules for: its tax may have another
 * name than VAT, and `noRules.json` holds the few texts that have to say something else there, by the same keys.
 */
function textsOf(language: Language) {
  const { noRules, ...translation } = catalogueOf(language)
  return { translation, noRules: withoutVat(replacedBy(translation, noRules as Messages), language) }
}

void i18n
  .use(numbersInTexts)
  .use(initReactI18next)
  .init({
    resources: {
      en: textsOf('en'),
      fr: textsOf('fr'),
      de: textsOf('de'),
      it: textsOf('it'),
    },
    lng: detectLanguage(readPreference(PREFERENCE), navigator.languages),
    fallbackLng: 'en',
    supportedLngs: Object.keys(LANGUAGES),
    // React escapes what it shows. Each value goes through `numbersInTexts`.
    interpolation: { escapeValue: false, alwaysFormat: true },
    initAsync: false,
  })

document.documentElement.lang = i18n.language
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
})

/**
 * Shows the interface in the language that an account brings, and keeps it on this device. Nobody chose: no one is
 * told.
 */
export async function applyLanguage(language: Language): Promise<void> {
  writePreference(PREFERENCE, language)
  await i18n.changeLanguage(language)
}

const listeners = new Set<(language: Language) => void>()

/** Calls the listener each time a person chooses a language. Returns the function that stops it. */
export function onLanguageChosen(listener: (language: Language) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shows the interface in the language that a person chose, keeps it on this device and tells those who listen. */
export async function chooseLanguage(language: Language): Promise<void> {
  await applyLanguage(language)
  for (const listener of listeners) listener(language)
}

export { useDistanceUnit, useLocale, useTranslation } from './locale.ts'
