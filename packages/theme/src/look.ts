import { accentGround, pointedButton } from './blend.ts'
import { contrast } from './contrast.ts'
import { fromOklch, toOklch } from './oklch.ts'
import { type ColorTokens, reimbearTheme, type Theme } from './tokens.ts'

/** What a company chooses for its look, beside its images. `null` is what Reimbear has by default. */
export type Look = {
  name: string | null
  /** The main colour, of buttons. */
  primary: string | null
  /** The accent colour, of links and quiet grounds. */
  accent: string | null
  /** The text of the sign-in page. */
  welcome: string | null
  /** The text at the end of emails. */
  footer: string | null
  showBear: boolean
}

/** A colour that was hard to read as typed, and the shade that takes its place in one mode. */
export type Adjustment = { mode: 'light' | 'dark'; token: keyof ColorTokens; from: string; to: string }

/** A value is not a look. `field` is the field at fault, or null when the value is no object at all. */
export class LookRefused extends Error {
  override readonly name = 'LookRefused'
  readonly field: string | null

  /** `reason` is shown and logged, so it never holds what was typed, nor the name of an unknown field. */
  constructor(field: string | null, reason: string) {
    super(reason)
    this.field = field
  }
}

const FIELDS = ['name', 'primary', 'accent', 'welcome', 'footer', 'showBear'] as const satisfies (keyof Look)[]
const HEX_COLOR = /^#[0-9a-f]{6}$/i
const NAME_MAX_LENGTH = 200
const TEXT_MAX_LENGTH = 300
// Characters that cannot be seen or that turn the direction of a text, also where Unicode counts them as letters.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u

/** Reads a look that someone typed or that was stored. Throws `LookRefused` for the first field that is not valid. */
export function parseLook(value: unknown): Look {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LookRefused(null, 'A look must be an object')
  }
  const known: readonly string[] = FIELDS
  const unknown = Object.keys(value).find((field) => !known.includes(field))
  if (unknown !== undefined) throw new LookRefused(unknown, 'The look has an unknown field')

  const { name, primary, accent, welcome, footer, showBear }: Partial<Record<keyof Look, unknown>> = value
  if (typeof showBear !== 'boolean') throw new LookRefused('showBear', 'showBear must be true or false')
  return {
    name: parseName(name),
    primary: parseColor('primary', primary),
    accent: parseColor('accent', accent),
    welcome: parseText('welcome', welcome),
    footer: parseText('footer', footer),
    showBear,
  }
}

/** The rules are those of every name that people choose: it also ends in subjects of emails and in exports. */
function parseName(value: unknown): string | null {
  if (value === null) return null
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : ''
  if (!hasLength(name, NAME_MAX_LENGTH) || INVISIBLE.test(name) || name.includes('://')) {
    throw new LookRefused('name', `name must be one line of 1 to ${NAME_MAX_LENGTH} characters, without a web address`)
  }
  return name
}

function parseColor(field: 'primary' | 'accent', value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    throw new LookRefused(field, `${field} must be a 6-digit hex colour`)
  }
  return value
}

/** Text of one or several lines. */
function parseText(field: 'welcome' | 'footer', value: unknown): string | null {
  if (value === null) return null
  const isText = typeof value === 'string' && value.trim() !== '' && hasLength(value, TEXT_MAX_LENGTH)
  if (!isText || INVISIBLE.test(value.replace(/\r?\n/g, ''))) {
    throw new LookRefused(field, `${field} must be plain text of 1 to ${TEXT_MAX_LENGTH} characters`)
  }
  return value
}

/** Characters are counted as code points, as the database counts them. */
function hasLength(text: string, most: number): boolean {
  const length = [...text].length
  return length >= 1 && length <= most
}

const READABLE_TEXT = 4.5
const VISIBLE_SHAPE = 3
const LIGHTNESS_STEP = 0.01
// A quiet ground is so close to the page that a larger step could make it disappear.
const GROUND_LIGHTNESS_STEP = 0.001
const BUTTON_TEXTS = [reimbearTheme.colors.light.text, reimbearTheme.colors.light.onPrimary] as const

/**
 * The theme of a company: that of Reimbear with the name and the two colours of its look. A colour that is hard to read
 * in a mode gives way to its nearest legible shade there, and `adjusted` tells which. The images are not in a look, so
 * the logo and the mark stay those of Reimbear.
 */
export function companyTheme(look: Look): { theme: Theme; adjusted: Adjustment[] } {
  const light = companyColors('light', look)
  const dark = companyColors('dark', look)
  return {
    theme: {
      ...reimbearTheme,
      name: look.name ?? reimbearTheme.name,
      colors: { light: light.colors, dark: dark.colors },
    },
    adjusted: [...light.adjusted, ...dark.adjusted],
  }
}

function companyColors(mode: 'light' | 'dark', look: Look): { colors: ColorTokens; adjusted: Adjustment[] } {
  const colors = { ...reimbearTheme.colors[mode] }
  const adjusted: Adjustment[] = []
  const choose = (token: 'primary' | 'link', from: string, isLegible: (shade: string) => boolean) => {
    const to = nearestShade(from, isLegible)
    colors[token] = to
    if (to !== from) adjusted.push({ mode, token, from, to })
  }

  if (look.primary !== null && !isDefault('primary', look.primary)) {
    choose('primary', look.primary, (shade) => {
      const isVisible = [colors.background, colors.panel].every((ground) => contrast(shade, ground) >= VISIBLE_SHAPE)
      // Neither text can be read on a grey of middle lightness. The button changes under the pointer, its text does not.
      const buttons = [shade, pointedButton({ primary: shade, background: colors.background })]
      return isVisible && isReadableOn(buttonText(shade), buttons)
    })
    colors.onPrimary = buttonText(colors.primary)
  }
  if (look.accent !== null && !isDefault('link', look.accent)) {
    choose('link', look.accent, (shade) =>
      isReadableOn(shade, [
        colors.background,
        colors.panel,
        accentGround({ link: shade, background: colors.background }),
      ]),
    )
    colors.highlight = quietGround(colors, look.accent)
  }
  return { colors, adjusted }
}

/**
 * Whether a colour is the one that Reimbear shows by default, in light mode. Such a colour is no choice: it keeps the
 * default of both modes, where the dark one is another colour and not a shade of the light one.
 */
function isDefault(token: 'primary' | 'link', color: string): boolean {
  return color.toLowerCase() === reimbearTheme.colors.light[token].toLowerCase()
}

/** The more legible of the darkest and the lightest text of the brand. */
function buttonText(ground: string): string {
  const [darkest, lightest] = BUTTON_TEXTS
  return contrast(darkest, ground) > contrast(lightest, ground) ? darkest : lightest
}

function isReadableOn(text: string, grounds: string[]): boolean {
  return grounds.every((ground) => contrast(text, ground) >= READABLE_TEXT)
}

/**
 * The ground of what is selected or pointed at: as light and as pale as the default one, in the hue of the accent. It
 * comes closer to the page when a text would be hard to read on it.
 */
function quietGround(colors: ColorTokens, accent: string): string {
  const { lightness, chroma } = toOklch(colors.highlight)
  const own = toOklch(accent)
  const tint = fromOklch({ lightness, chroma: Math.min(chroma, own.chroma), hue: own.hue })
  const texts = [colors.text, colors.textMuted, colors.link]
  return nearestShade(tint, (shade) => texts.every((text) => isReadableOn(text, [shade])), GROUND_LIGHTNESS_STEP)
}

/** The colour itself when it is legible, or else the same hue at the nearest lightness that is. */
function nearestShade(color: string, isLegible: (shade: string) => boolean, step = LIGHTNESS_STEP): string {
  if (isLegible(color)) return color
  const start = toOklch(color)
  for (let count = 1; count * step <= 1; count++) {
    for (const lightness of [start.lightness - count * step, start.lightness + count * step]) {
      if (lightness < 0 || lightness > 1) continue
      const shade = fromOklch({ ...start, lightness })
      if (isLegible(shade)) return shade
    }
  }
  throw new Error('No shade of the colour is legible')
}
