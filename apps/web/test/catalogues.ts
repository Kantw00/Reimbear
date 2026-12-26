import type { Language } from '../src/i18n/index.ts'

export type Catalogue = { [key: string]: string | Catalogue }

const files = import.meta.glob<Catalogue>('../src/i18n/locales/*/*.json', { eager: true, import: 'default' })

/** Every message of a language, those of the component gallery included, by the group that holds it. */
export function catalogueOf(language: Language): Catalogue {
  const catalogue: Catalogue = {}
  for (const [path, messages] of Object.entries(files)) {
    const [, folder, group = ''] = /([^/]+)\/([^/]+)\.json$/.exec(path) ?? []
    if (folder === language) Object.assign(catalogue, group === 'common' ? messages : { [group]: messages })
  }
  return catalogue
}
