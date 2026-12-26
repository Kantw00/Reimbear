import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type ColorTokens, contrast, reimbearTheme } from '@reimbear/theme'
import { expect, test } from 'vitest'

type Token = keyof ColorTokens

/**
 * Every blend of two theme colours that a style sheet may use as a ground, with the colours that are read on it.
 * A style sheet that blends colours in another way fails the first test: add the blend here with what is read on it,
 * so that its contrast is checked.
 */
const GROUNDS: Record<string, Token[]> = {
  // --rb-accent-background: information alerts and accent badges.
  'color-mix(in srgb, var(--rb-link) 14%, var(--rb-background))': ['text', 'link'],
  // The main button under the pointer.
  'color-mix(in srgb, var(--rb-primary) 84%, var(--rb-background))': ['onPrimary'],
}

const BLEND = /color-mix\([^;]*\)(?=;)/g
const TWO_THEME_COLOURS = /^color-mix\(in srgb, var\(--rb-([a-z-]+)\) (\d+)%, var\(--rb-([a-z-]+)\)\)$/

function token(property: string): Token {
  return property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()) as Token
}

/** The colour that `color-mix(in srgb, a share%, b)` gives for two opaque colours. */
function blend(a: string, share: number, b: string): string {
  const channel = (colour: string, index: number) => Number.parseInt(colour.slice(1 + 2 * index, 3 + 2 * index), 16)
  const mixed = [0, 1, 2].map((index) =>
    Math.round((channel(a, index) * share + channel(b, index) * (100 - share)) / 100),
  )
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

async function blendsInStyleSheets(): Promise<string[]> {
  const source = join(import.meta.dirname, '../src')
  const files = (await readdir(source, { recursive: true })).filter((file) => file.endsWith('.css'))
  const sheets = await Promise.all(files.map((file) => readFile(join(source, file), 'utf8')))
  return [...new Set(sheets.flatMap((sheet) => sheet.match(BLEND) ?? []))].sort()
}

test('style sheets blend theme colours only in the ways whose contrast is checked', async () => {
  expect(await blendsInStyleSheets()).toEqual(Object.keys(GROUNDS).sort())
})

test('no style sheet sets a colour that the theme gives', async () => {
  // The quiet ground, --rb-highlight, was a blend once. It is a colour of the theme, and only the theme sets it.
  const source = join(import.meta.dirname, '../src')
  const files = (await readdir(source, { recursive: true })).filter((file) => file.endsWith('.css'))
  const properties = Object.keys(reimbearTheme.colors.light).map(
    (name) => `--rb-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
  )
  expect(properties).toContain('--rb-highlight')
  for (const file of files) {
    const sheet = await readFile(join(source, file), 'utf8')
    for (const property of properties) expect(sheet, `${property} in ${file}`).not.toContain(`${property}:`)
  }
})

test.each(Object.entries(GROUNDS))('%s keeps what is read on it readable', (expression, foregrounds) => {
  const [, first = '', share = '', second = ''] = TWO_THEME_COLOURS.exec(expression) ?? []
  for (const mode of ['light', 'dark'] as const) {
    const colours = reimbearTheme.colors[mode]
    const ground = blend(colours[token(first)], Number(share), colours[token(second)])
    for (const foreground of foregrounds) {
      expect(contrast(colours[foreground], ground), `${foreground} on ${ground} in ${mode}`).toBeGreaterThanOrEqual(4.5)
    }
  }
})

test('the blend is the one a browser computes', () => {
  expect(blend('#000000', 50, '#ffffff')).toBe('#808080')
  expect(blend('#4A3AA7', 14, '#FFFFFF')).toBe('#e6e3f3')
  expect(blend('#FFC53D', 100, '#1B0F0A')).toBe('#ffc53d')
})
