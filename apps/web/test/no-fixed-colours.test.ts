import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fixedColours, fixedColoursIn } from './fixed-colours.ts'

const source = join(import.meta.dirname, '../src')

test('components contain no fixed colours', async () => {
  expect(await fixedColoursIn(source, { except: ['illustrations'] })).toEqual([])
})

test('a hex colour, a colour function and a colour name are found in a style sheet', () => {
  const css = [
    '.a { color: #2A1710; border: 1px solid #fff; }',
    '.b { background: rgb(0 0 0 / 10%); box-shadow: 0 1px hsl(0deg 0% 0%); }',
    '.c { color: white; outline: 2px solid RebeccaPurple; }',
    '.d { fill: oklch(60% 0.1 80); stroke: color(display-p3 1 0 0); }',
  ].join('\n')
  expect(fixedColours(css, 'css')).toEqual([
    '1: #2A1710',
    '1: #fff',
    '2: rgb(',
    '2: hsl(',
    '3: white',
    '3: RebeccaPurple',
    '4: oklch(',
    '4: color(',
  ])
})

test('colours taken from the theme are not reported', () => {
  const css = [
    '.a { color: var(--rb-text); background: color-mix(in srgb, var(--rb-link) 14%, var(--rb-background)); }',
    '.b { white-space: nowrap; border-color: transparent; fill: currentColor; }',
    '.c { --rb-gold: var(--rb-primary); color: var(--rb-gold); }',
    '.tan .red { color: inherit; }',
    '.d { mask: url(#fade); }',
  ].join('\n')
  expect(fixedColours(css, 'css')).toEqual([])
})

test('a fixed colour is found in a script', () => {
  const script = [
    '<path fill="#FFC53D" stroke="red" />',
    "const style = { color: 'white', background: `rgba(0, 0, 0, 0.5)` }",
  ].join('\n')
  expect(fixedColours(script, 'script')).toEqual(['1: #FFC53D', '1: red', '2: white', '2: rgba('])
})

test('ordinary words and theme colours in a script are not reported', () => {
  const script = [
    '<path stroke="currentColor" fill="none" />',
    "const label = 'The red button is gold'",
    '<a href="#main">&#8217;</a>',
  ].join('\n')
  expect(fixedColours(script, 'script')).toEqual([])
})

test('the folders named as exceptions are skipped', async () => {
  const fixtures = join(import.meta.dirname, 'fixtures/colours')
  expect(await fixedColoursIn(fixtures)).toEqual(['illustrations/Bear.tsx:1: #FFC53D', 'panel.css:2: #fff1c9'])
  expect(await fixedColoursIn(fixtures, { except: ['illustrations'] })).toEqual(['panel.css:2: #fff1c9'])
})
