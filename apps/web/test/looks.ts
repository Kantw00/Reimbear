import { companyTheme, type Look } from '@reimbear/theme'

/** Colours that companies choose in the tests. The orange is too light to be read on white. */
export const TEAL = '#0f5c5c'
export const ORANGE = '#e8833a'
export const VIOLET = '#5b2a86'

export const NO_IMAGE = { 'logo-light': null, 'logo-dark': null, icon: null, welcome: null }

/** What `GET /api/look` answers for a company that published this. */
export function publishedLook(look: Partial<Look>, assets: Partial<Record<keyof typeof NO_IMAGE, string>> = {}) {
  const full: Look = {
    ...{ name: null, primary: null, accent: null, welcome: null, footer: null, showBear: true },
    ...look,
  }
  const { name, colors } = companyTheme(full).theme
  const { welcome, showBear } = full
  return { name, colours: colors, assets: { ...NO_IMAGE, ...assets }, welcome, showBear, version: 1 }
}
