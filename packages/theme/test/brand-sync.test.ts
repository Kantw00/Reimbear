import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { isBrandCurrent } from '../scripts/sync-brand.mjs'
import { reimbearTheme } from '../src/index.ts'

const brand = join(import.meta.dirname, '../../../brand')
const directory = mkdtempSync(join(tmpdir(), 'reimbear-brand-'))
afterAll(() => rmSync(directory, { recursive: true }))

/** A copy of the brand folder in which one file has had some text replaced. */
function changedBrand(file: string, from: string, to: string): string {
  const copy = mkdtempSync(join(directory, 'brand-'))
  cpSync(brand, copy, { recursive: true })
  const content = readFileSync(join(copy, file), 'utf8')
  expect(content).toContain(from)
  writeFileSync(join(copy, file), content.replace(from, to))
  return copy
}

test('the theme is the approved brand', () => {
  expect(isBrandCurrent(), 'Run pnpm --filter @reimbear/theme sync-brand').toBe(true)
})

test.each([
  ['a colour', 'tokens.json', '#4A3AA7', '#4A3AA8'],
  ['the radius', 'tokens.json', '"radius": 18', '"radius": 16'],
  ['the logo', 'logo/logo-horizontal.svg', 'Reimbear logo', 'Another logo'],
  ['the dark logo', 'logo/logo-horizontal-dark.svg', 'Reimbear logo', 'Another logo'],
  ['the mark', 'logo/mark.svg', 'Reimbear mark', 'Another mark'],
  ['the dark mark', 'logo/mark-dark.svg', 'Reimbear mark', 'Another mark'],
  ['the small mark', 'logo/mark-small.svg', 'Reimbear small mark', 'Another mark'],
])('the theme is out of date once %s of the brand changes', (_, file, from, to) => {
  expect(isBrandCurrent(changedBrand(file, from, to))).toBe(false)
})

test('the theme carries the brand files as they are', () => {
  const svg = (name: string) => readFileSync(join(brand, 'logo', `${name}.svg`), 'utf8')
  expect(reimbearTheme.name).toBe('Reimbear')
  expect(reimbearTheme.logo).toEqual({ light: svg('logo-horizontal'), dark: svg('logo-horizontal-dark') })
  expect(reimbearTheme.mark).toEqual({ light: svg('mark'), dark: svg('mark-dark'), small: svg('mark-small') })
  const { colors, radius, fontFamily } = JSON.parse(readFileSync(join(brand, 'tokens.json'), 'utf8'))
  expect(reimbearTheme).toMatchObject({ colors, radius, fontFamily })
})
