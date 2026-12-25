// Writes src/brand.generated.ts from the approved brand in brand/, the single source of the default theme.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BRAND_DIRECTORY = fileURLToPath(new URL('../../../brand', import.meta.url))
const GENERATED_FILE = fileURLToPath(new URL('../src/brand.generated.ts', import.meta.url))

/** A string as a TypeScript literal in single quotes, the quote style of this repository. */
function literal(/** @type {string} */ text) {
  return `'${JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
}

/** The text of the generated file for the brand in the given folder. */
function render(/** @type {string} */ brandDirectory) {
  const tokens = JSON.parse(readFileSync(join(brandDirectory, 'tokens.json'), 'utf8'))
  const svg = (/** @type {string} */ name) => literal(readFileSync(join(brandDirectory, 'logo', `${name}.svg`), 'utf8'))
  const colors = (/** @type {'light' | 'dark'} */ mode) =>
    Object.entries(tokens.colors[mode]).map(([token, value]) => `      ${token}: ${literal(value)},`)

  return [
    '// Generated from brand/ by scripts/sync-brand.mjs. Do not edit: run pnpm --filter @reimbear/theme sync-brand.',
    '// biome-ignore-all format: each brand file stays on one line, whatever its length',
    "import type { Theme } from './tokens.ts'",
    '',
    'export const brand: Theme = {',
    `  name: ${literal(tokens.name)},`,
    '  logo: {',
    `    light: ${svg('logo-horizontal')},`,
    `    dark: ${svg('logo-horizontal-dark')},`,
    '  },',
    '  mark: {',
    `    light: ${svg('mark')},`,
    `    dark: ${svg('mark-dark')},`,
    `    small: ${svg('mark-small')},`,
    '  },',
    '  colors: {',
    '    light: {',
    ...colors('light'),
    '    },',
    '    dark: {',
    ...colors('dark'),
    '    },',
    '  },',
    `  radius: ${Number(tokens.radius)},`,
    `  fontFamily: ${literal(tokens.fontFamily)},`,
    '}',
    '',
  ].join('\n')
}

/** Tells whether src/brand.generated.ts is what this script would write from the brand folder. */
export function isBrandCurrent(brandDirectory = BRAND_DIRECTORY) {
  return readFileSync(GENERATED_FILE, 'utf8') === render(brandDirectory)
}

if (import.meta.main) writeFileSync(GENERATED_FILE, render(BRAND_DIRECTORY))
