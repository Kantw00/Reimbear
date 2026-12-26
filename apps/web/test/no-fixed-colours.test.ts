import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fixedColours, fixedColoursIn } from './fixed-colours.ts'

const source = join(import.meta.dirname, '../src')

// What a template of a sample script puts into its string. It is written in two parts, so that it is not one here.
const inserted = (name: string) => ['$', `{${name}}`].join('')

test('components contain no fixed colours', async () => {
  // A flag has the colours of its country, whatever the theme.
  expect(await fixedColoursIn(source, { except: ['illustrations', 'FlagIcon.tsx'] })).toEqual([])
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

test('a colour on a later line of a declaration is found, on its own line', () => {
  const css = [
    '.a {',
    '  box-shadow:',
    '    inset 0 0 0 2px red,',
    '    0 1px 2px black;',
    '  transition:',
    '    background-color 160ms,',
    '    color 160ms;',
    '}',
  ].join('\n')
  expect(fixedColours(css, 'css')).toEqual(['3: red', '4: black'])
})

test('the first colour inside a function is found', () => {
  const css = [
    '.a { background: linear-gradient(#fff1c9, var(--rb-panel)); }',
    '.b { color: light-dark(#ffffff,#000000); }',
    '.c { background: linear-gradient(red, transparent); }',
  ].join('\n')
  expect(fixedColours(css, 'css')).toEqual(['1: #fff1c9', '2: #ffffff', '2: #000000', '3: red'])
})

test('the colours of the system are found too', () => {
  const css = [
    '.a { color: CanvasText; background: Canvas; }',
    '.b { outline: 2px solid Highlight; border-color: buttonborder; }',
    '.c { color: GrayText; background: ThreeDFace; }',
  ].join('\n')
  expect(fixedColours(css, 'css')).toEqual([
    '1: CanvasText',
    '1: Canvas',
    '2: Highlight',
    '2: buttonborder',
    '3: GrayText',
    '3: ThreeDFace',
  ])
})

test('what only looks like a colour in a style sheet is not reported', () => {
  const css = [
    '/* A white panel: the red line is #fff. */',
    '.snow:hover, a:not(.gold) { color: inherit; }',
    '#fade, #add { mask: url(#bed); background: url("#fff.svg"); }',
    '.a { transition: background 160ms, color 160ms; will-change: background; }',
    '.b { animation: gold 1s; font-family: "Tan Pearl", Linen; content: "red"; }',
    '.c { rotate: calc(tan(45deg) * 1turn); view-transition-name: canvas; }',
    '.d { appearance: menulist; background: var(--rb-highlight); scrollbar-gutter: stable; }',
    '@media (prefers-color-scheme: dark) { .e { color: var(--rb-text); } }',
    '@container field (min-width: 32rem) { .f { color: inherit; } }',
  ].join('\n')
  expect(fixedColours(css, 'css')).toEqual([])
})

test('a colour name inside a longer string of a script is found', () => {
  const script = [
    `const style = { border: '1px solid red', boxShadow: \`inset 0 0 0 2px ${inserted('ring')}, 0 1px 2px black\` }`,
    '<p style="color: white; background: #000">',
    'const shadow = `',
    '  0 1px 2px Black,',
    '  0 0 0 1px CanvasText',
    '`',
    "element.style.outline = '2px solid Highlight'",
    '<rect fill="CanvasText" stroke="ButtonBorder" />',
    "const ground = 'linear-gradient(to right, gold, var(--rb-panel))'",
  ].join('\n')
  expect(fixedColours(script, 'script')).toEqual([
    '1: red',
    '1: black',
    '2: white',
    '2: #000',
    '4: Black',
    '5: CanvasText',
    '7: Highlight',
    '8: CanvasText',
    '8: ButtonBorder',
    '9: gold',
  ])
})

test('words of a script that are not colours are not reported', () => {
  const script = [
    '<ul role="menu"><li role="menuitem">Window</li></ul>',
    "document.createElement('canvas').closest('mark, field')",
    "test('a red line of 2 px is drawn around the white panel', () => {})",
    "const token = property === 'background' ? 'highlight' : 'window'",
    "// The panel isn't red, and it's not white either",
    "const label = t('alert.info', { tone: 'accent' })",
    "import mask from './mask.svg?url#fade'",
    `const shape = \`M 0 0 L ${inserted('width')} 0\``,
  ].join('\n')
  expect(fixedColours(script, 'script')).toEqual([])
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
