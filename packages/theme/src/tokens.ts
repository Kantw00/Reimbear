import { brand } from './brand.generated.ts'

/** Every colour of a theme, in the order in which they are written. */
export const COLOR_TOKENS = [
  'background',
  'panel',
  'text',
  'textMuted',
  'border',
  'highlight',
  'primary',
  'onPrimary',
  'link',
  'success',
  'successBackground',
  'warning',
  'warningBackground',
  'danger',
  'dangerBackground',
] as const

export type ColorTokens = Record<(typeof COLOR_TOKENS)[number], string>

export type Theme = {
  name: string
  /** The logo with the name, as SVG markup. */
  logo: { light: string; dark: string }
  /** The mark alone, as SVG markup. `small` is the simplified mark for 32 px and below. */
  mark: { light: string; dark: string; small: string }
  colors: { light: ColorTokens; dark: ColorTokens }
  /** The corner radius of cards and panels, in pixels. */
  radius: number
  fontFamily: string
}

/** The default theme: the approved Reimbear brand. */
export const reimbearTheme: Theme = brand
