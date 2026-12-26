import { COLOR_TOKENS, type ColorTokens, type Theme } from './tokens.ts'

// A theme can hold values that a company chose. Only values of these forms are written, so that none can add a rule.
const HEX_COLOR = /^#[0-9a-f]{6}$/i
const FONT_NAME = /^[\p{L}\p{Nd}][\p{L}\p{Nd} -]*$/u
const MAX_RADIUS = 32

/** The colours of one mode. Colours outside `COLOR_TOKENS` are left out, so that no name can add a rule either. */
function colorDeclarations(scheme: 'light' | 'dark', colors: ColorTokens): string[] {
  const lines = [`color-scheme: ${scheme};`]
  for (const token of COLOR_TOKENS) {
    const value: unknown = colors[token]
    if (typeof value !== 'string' || !HEX_COLOR.test(value)) throw new Error(`${token} must be a hex colour`)
    lines.push(`--rb-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}: ${value};`)
  }
  return lines
}

function block(selector: string, lines: string[], indent = ''): string {
  return [`${indent}${selector} {`, ...lines.map((line) => `${indent}  ${line}`), `${indent}}`].join('\n')
}

/**
 * Writes a theme as CSS custom properties. Light values apply by default, whatever the device says. Dark values apply
 * when the root element has `data-theme="dark"`, or when it has `data-theme="system"` and the device is set to dark.
 * Throws when a value is not of the expected form. Messages name the field and never include the value.
 */
export function themeToCss(theme: Theme): string {
  const radius: unknown = theme.radius
  if (typeof radius !== 'number' || !(radius >= 0 && radius <= MAX_RADIUS)) {
    throw new Error(`radius must be a number from 0 to ${MAX_RADIUS}`)
  }
  const fontFamily: unknown = theme.fontFamily
  if (typeof fontFamily !== 'string' || !FONT_NAME.test(fontFamily)) throw new Error('fontFamily must be a font name')

  const light = colorDeclarations('light', theme.colors.light)
  const dark = colorDeclarations('dark', theme.colors.dark)
  return [
    block(':root', [...light, `--rb-radius: ${radius}px;`, `--rb-font-family: "${fontFamily}";`]),
    block(':root[data-theme="dark"]', dark),
    `@media (prefers-color-scheme: dark) {\n${block(':root[data-theme="system"]', dark, '  ')}\n}`,
    '',
  ].join('\n')
}
