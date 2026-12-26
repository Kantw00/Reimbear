import { expect, test } from 'vitest'
import { reimbearTheme, type Theme, themeToCss } from '../src/index.ts'

const modes = ['light', 'dark'] as const

function withColor(mode: (typeof modes)[number], token: string, value: unknown): Theme {
  const colors = { ...reimbearTheme.colors, [mode]: { ...reimbearTheme.colors[mode], [token]: value } }
  return { ...reimbearTheme, colors }
}

/** A theme whose field holds a value that its type forbids, as stored data could. */
function withField(field: 'radius' | 'fontFamily', value: unknown): Theme {
  return { ...reimbearTheme, [field]: value } as Theme
}

test('css carries both modes', () => {
  const css = themeToCss(reimbearTheme)
  expect(css).toContain('--rb-text-muted: #6B5247')
  expect(css).toContain('@media (prefers-color-scheme: dark)')
  expect(css).toContain(':root[data-theme="dark"]')
  expect(css).toContain('--rb-primary: #FFC53D')
})

test('a value that could inject CSS is refused', () => {
  const light = { ...reimbearTheme.colors.light, text: 'red; } body { display: none' }
  expect(() => themeToCss({ ...reimbearTheme, colors: { ...reimbearTheme.colors, light } })).toThrow(
    'text must be a hex colour',
  )
  expect(() => themeToCss({ ...reimbearTheme, fontFamily: 'x; } * { color: red' })).toThrow(
    'fontFamily must be a font name',
  )
})

test('light is the default, dark is a choice, and the device decides only when asked', () => {
  const css = themeToCss(reimbearTheme)
  expect(css).toMatch(/^:root \{\n {2}color-scheme: light;\n/)
  expect(css).toContain('\n:root[data-theme="dark"] {\n  color-scheme: dark;\n')
  expect(css).toMatch(
    /@media \(prefers-color-scheme: dark\) \{\n {2}:root\[data-theme="system"\] \{\n {4}color-scheme: dark;\n/,
  )
  expect(css).not.toContain(':not(')
})

test('each block holds the colours of its own mode only', () => {
  const [light, chosen, system, ...rest] = themeToCss(reimbearTheme).split(/^(?=:root|@media)/m)
  expect(rest).toEqual([])
  expect(light).toContain('--rb-background: #FFFFFF;')
  expect(light).not.toContain('#1B0F0A')
  for (const dark of [chosen, system]) {
    expect(dark).toContain('--rb-background: #1B0F0A;')
    expect(dark).not.toContain('#FFFFFF')
  }
})

test('every colour becomes a property named in kebab case, in each block', () => {
  const css = themeToCss(reimbearTheme)
  const properties = [
    'background',
    'panel',
    'text',
    'text-muted',
    'border',
    'highlight',
    'primary',
    'on-primary',
    'link',
    'success',
    'success-background',
    'warning',
    'warning-background',
    'danger',
    'danger-background',
  ]
  for (const property of properties) expect(css.match(new RegExp(`--rb-${property}: #`, 'g'))).toHaveLength(3)
  expect(css.match(/--rb-[a-z-]+: #/g)).toHaveLength(3 * properties.length)
})

test('the radius, in pixels, and the quoted font family are written once, on the root', () => {
  const css = themeToCss(reimbearTheme)
  expect(css.match(/--rb-(radius|font-family): .*/g)).toEqual(['--rb-radius: 18px;', '--rb-font-family: "Gabarito";'])
  expect(css.indexOf('--rb-font-family')).toBeLessThan(css.indexOf('@media'))
})

test('the css holds nothing that could end a style element', () => {
  expect(themeToCss(reimbearTheme)).not.toMatch(/[<>]/)
})

test.each(modes)('a %s colour that is not a 6-digit hex colour is refused', (mode) => {
  for (const value of ['#FFF', '#FFFFFF80', 'FFFFFF', 'red', 'var(--x)', '#FFFFFF;', '#FFFFFF\n', '', undefined, 0]) {
    expect(() => themeToCss(withColor(mode, 'danger', value))).toThrow('danger must be a hex colour')
  }
})

test.each(modes)('a %s colour in lower case is accepted', (mode) => {
  expect(themeToCss(withColor(mode, 'link', '#abcdef'))).toContain('--rb-link: #abcdef;')
})

test('a colour that the theme does not know is not written', () => {
  const css = themeToCss(withColor('light', 'x: 0; } body { display: none', '#000000'))
  expect(css).toBe(themeToCss(reimbearTheme))
})

test.each([-1, 32.5, 33, Number.NaN, Number.POSITIVE_INFINITY, '18', '0; } body { display: none', null, undefined])(
  'a radius of %o is refused',
  (radius) => {
    expect(() => themeToCss(withField('radius', radius))).toThrow('radius must be a number from 0 to 32')
  },
)

test.each([
  [0, '0px'],
  [4.5, '4.5px'],
  [32, '32px'],
])('a radius of %j is accepted', (radius, written) => {
  expect(themeToCss(withField('radius', radius))).toContain(`--rb-radius: ${written};`)
})

test.each([
  '',
  ' ',
  'Gabarito"',
  "Gabarito'",
  'Gabarito, serif',
  'Gab\\arito',
  'Gabarito\n',
  'url(x)',
  18,
  null,
  undefined,
])('a font family of %j is refused', (fontFamily) => {
  expect(() => themeToCss(withField('fontFamily', fontFamily))).toThrow('fontFamily must be a font name')
})

test.each(['Source Sans 3', 'IBM Plex-Sans', 'Züri'])('a font family of %j is accepted', (fontFamily) => {
  expect(themeToCss(withField('fontFamily', fontFamily))).toContain(`--rb-font-family: "${fontFamily}";`)
})
