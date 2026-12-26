import type { paths } from '@reimbear/api-types'
import { type Look, LookRefused, parseLook, reimbearTheme } from '@reimbear/theme'

/** A look with its images, as the server keeps it. */
export type FullLook = paths['/api/look/draft']['get']['responses'][200]['content']['application/json']['draft']

/** What is typed and chosen on the page, apart from the images. */
export type LookForm = {
  name: string
  primary: string
  accent: string
  welcome: string
  /** The end of the emails. The page does not ask for it, and gives it back as it was stored. */
  footer: string | null
  showBear: boolean
}

export type TextName = 'name' | 'welcome'

const { primary, link } = reimbearTheme.colors.light

/** What a company has that chose nothing. */
export const NO_LOOK: FullLook = {
  ...{ name: null, primary: null, accent: null, welcome: null, footer: null, showBear: true },
  assets: { 'logo-light': null, 'logo-dark': null, icon: null, welcome: null },
}

/** Whether a company chose anything at all. */
export function isOwn({ assets, showBear, ...chosen }: FullLook): boolean {
  return !showBear || [...Object.values(chosen), ...Object.values(assets)].some((value) => value !== null)
}

/** The page shows what Reimbear has where the company chose nothing. */
export function formOf(look: FullLook): LookForm {
  return {
    name: look.name ?? reimbearTheme.name,
    primary: look.primary ?? primary,
    accent: look.accent ?? link,
    welcome: look.welcome ?? '',
    footer: look.footer,
    showBear: look.showBear,
  }
}

/** The other way round: what is as Reimbear has it is no choice of the company, and follows Reimbear later. */
export function lookOf(form: LookForm): Look {
  const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase()
  return {
    name: form.name.trim() === reimbearTheme.name ? null : form.name,
    primary: isSame(form.primary, primary) ? null : form.primary,
    accent: isSame(form.accent, link) ? null : form.accent,
    welcome: form.welcome.trim() === '' ? null : form.welcome,
    footer: form.footer,
    showBear: form.showBear,
  }
}

/** The look, or the first field that no look can have as it is. */
export function readForm(form: LookForm): Look | TextName {
  try {
    return parseLook(lookOf(form))
  } catch (error) {
    // The colours come from a field that gives nothing else.
    if (error instanceof LookRefused && error.field !== null) return error.field as TextName
    throw error
  }
}
