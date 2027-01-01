import { ANY_COUNTRY_CODES, type AnyCountry } from '@reimbear/core'
import { LANGUAGES, plain, plainForms } from '@reimbear/places'

/** Names that people type and that `Intl` does not give, in the four languages. */
const ALSO: Partial<Record<AnyCountry, readonly string[]>> = {
  AE: ['UAE', 'VAE', 'EAU'],
  CI: ['Ivory Coast', 'Costa d’Avorio', 'Elfenbeinküste'],
  CZ: ['Czech Republic', 'République tchèque', 'Tschechische Republik', 'Repubblica Ceca'],
  GB: ['UK', 'U.K.', 'Great Britain', 'England', 'Grande-Bretagne', 'Angleterre', 'Grossbritannien', 'Gran Bretagna'],
  IE: ['Republic of Ireland'],
  KR: ['Korea', 'Corée', 'Corea', 'Republic of Korea'],
  MM: ['Burma', 'Birmanie', 'Birmania'],
  NL: ['Holland', 'Hollande', 'Olanda', 'The Netherlands'],
  SZ: ['Swaziland'],
  TR: ['Turkey'],
  US: ['USA', 'U.S.', 'U.S.A.', 'United States of America', 'États-Unis d’Amérique', 'Vereinigte Staaten von Amerika'],
}

let codes: ReadonlyMap<string, AnyCountry> | undefined

function readNames(): ReadonlyMap<string, AnyCountry> {
  if (codes) return codes
  const names = (['long', 'short'] as const).flatMap((style) =>
    LANGUAGES.map((language) => new Intl.DisplayNames(language, { type: 'region', style, fallback: 'none' })),
  )
  const found = new Map<string, AnyCountry>()
  const add = (code: AnyCountry, name: string | undefined) => {
    for (const form of name === undefined ? [] : plainForms(name)) if (!found.has(form)) found.set(form, code)
  }
  for (const code of ANY_COUNTRY_CODES) add(code, code)
  for (const code of ANY_COUNTRY_CODES) for (const each of names) add(code, each.of(code))
  for (const code of ANY_COUNTRY_CODES) for (const name of ALSO[code] ?? []) add(code, name)
  codes = found
  return codes
}

/** The country that somebody means by its code or by its name in one of the four languages, or null. */
export const countryNamed = (text: string): AnyCountry | null => readNames().get(plain(text)) ?? null
