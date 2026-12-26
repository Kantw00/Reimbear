import { describe, expect, test } from 'vitest'
import { companyTheme, contrast, type Look, LookRefused, parseLook, reimbearTheme, themeToCss } from '../src/index.ts'
import { fromOklch, toOklch } from '../src/oklch.ts'
import { mixed, seededColors } from './colors.ts'

const MODES = ['light', 'dark'] as const
const NO_LOOK: Look = { name: null, primary: null, accent: null, welcome: null, footer: null, showBear: true }
const EXTREMES = ['#ffffff', '#000000', '#ffff00', '#00ff00', '#ff00ff', '#7f7f7f']
const { light, dark } = reimbearTheme.colors

describe('companyTheme', () => {
  const colors = [...EXTREMES, ...seededColors(1000)]
  // Two different colours in each look, so that nothing passes only because both are the same.
  const looks = colors.map((primary, index) => ({
    ...NO_LOOK,
    primary,
    accent: colors[(index + 1) % colors.length] ?? null,
  }))
  const themes = () =>
    looks.map((look) => ({ theme: companyTheme(look).theme, typed: `${look.primary} and ${look.accent}` }))

  test.each(MODES)('whatever the colours, %s text, links and buttons are readable', (mode) => {
    for (const look of [...looks, ...colors.map((color) => ({ ...NO_LOOK, primary: color, accent: color }))]) {
      const c = companyTheme(look).theme.colors[mode]
      const typed = `${look.primary} and ${look.accent}`
      expect(contrast(c.link, c.background), typed).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.link, c.panel), typed).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.onPrimary, c.primary), typed).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.primary, c.background), typed).toBeGreaterThanOrEqual(3)
      for (const token of ['text', 'textMuted', 'link'] as const) {
        expect(contrast(c[token], c.highlight), `${token} for ${typed}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test.each(MODES)('whatever the colours, a link and a text are readable on the accent ground, in %s mode', (mode) => {
    for (const { theme, typed } of themes()) {
      const c = theme.colors[mode]
      const ground = mixed(c.link, 14, c.background)
      expect(contrast(c.link, ground), typed).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.text, ground), typed).toBeGreaterThanOrEqual(4.5)
    }
  })

  test.each(MODES)('whatever the colours, a button stays readable under the pointer, in %s mode', (mode) => {
    for (const { theme, typed } of themes()) {
      const c = theme.colors[mode]
      expect(contrast(c.onPrimary, mixed(c.primary, 84, c.background)), typed).toBeGreaterThanOrEqual(4.5)
    }
  })

  test.each(MODES)('whatever the colours, the main colour stands out on the ground of a panel, in %s mode', (mode) => {
    for (const { theme, typed } of themes()) {
      expect(contrast(theme.colors[mode].primary, theme.colors[mode].panel), typed).toBeGreaterThanOrEqual(3)
    }
  })

  test.each(MODES)('only the colours of the brand change, in %s mode', (mode) => {
    for (const look of looks) {
      const { primary, onPrimary, link, highlight, ...others } = companyTheme(look).theme.colors[mode]
      expect(reimbearTheme.colors[mode]).toMatchObject(others)
      expect(Object.keys(others)).toHaveLength(11)
    }
  })

  test('the css of every theme can be written', () => {
    for (const look of looks) expect(() => themeToCss(companyTheme(look).theme)).not.toThrow()
  })

  test('a legible colour is left exactly as typed', () => {
    const { theme, adjusted } = companyTheme({ ...NO_LOOK, primary: '#0F5c5C', accent: '#A03c00' })
    expect(theme.colors.light).toMatchObject({ primary: '#0F5c5C', onPrimary: '#FFFFFF', link: '#A03c00' })
    expect(adjusted.filter(({ mode }) => mode === 'light')).toEqual([])
  })

  test('what was moved is returned, and nothing else', () => {
    for (const look of looks) {
      const { theme, adjusted } = companyTheme(look)
      const expected = MODES.flatMap((mode) => [
        { mode, token: 'primary', from: look.primary, to: theme.colors[mode].primary },
        { mode, token: 'link', from: look.accent, to: theme.colors[mode].link },
      ]).filter(({ from, to }) => from !== to)
      expect(adjusted).toEqual(expected)
    }
  })

  test('a colour moves to the nearest legible lightness and keeps its hue', () => {
    const orange = toOklch('#e8833a')
    const { link } = companyTheme({ ...NO_LOOK, accent: '#e8833a' }).theme.colors.light
    const steps = Math.round((orange.lightness - toOklch(link).lightness) / 0.01)
    const shade = (step: number) => fromOklch({ ...orange, lightness: orange.lightness - step * 0.01 })
    expect(steps).toBeGreaterThan(1)
    expect(link).toBe(shade(steps))
    // The accent ground, a tint of the link itself, is the hardest to read it on.
    const before = shade(steps - 1)
    expect(contrast(before, mixed(before, 14, light.background))).toBeLessThan(4.5)
  })

  test('text on a button is dark on a light colour and light on a dark one', () => {
    const onPrimary = (primary: string) => companyTheme({ ...NO_LOOK, primary }).theme.colors.dark.onPrimary
    expect(onPrimary('#ffff00')).toBe('#2A1710')
    expect(onPrimary('#c2185b')).toBe('#FFFFFF')
  })

  test('the quiet ground is a tint of the accent, apart from the page', () => {
    const highlight = (accent: string, mode: (typeof MODES)[number]) =>
      companyTheme({ ...NO_LOOK, accent }).theme.colors[mode].highlight
    for (const mode of MODES) {
      expect(Math.abs(toOklch(highlight('#0050b3', mode)).hue - toOklch('#0050b3').hue)).toBeLessThan(8)
      expect(toOklch(highlight('#7f7f7f', mode)).chroma).toBeLessThan(0.001)
      for (const color of colors) {
        const ground = contrast(highlight(color, mode), reimbearTheme.colors[mode].background)
        expect(ground, color).toBeGreaterThan(1.04)
        expect(ground, color).toBeLessThan(1.4)
      }
    }
  })

  test('a look without colours, or with those of Reimbear, is the default theme', () => {
    const own = { ...NO_LOOK, primary: light.primary, accent: light.link.toLowerCase() }
    for (const look of [NO_LOOK, own]) expect(companyTheme(look)).toEqual({ theme: reimbearTheme, adjusted: [] })
  })

  test('the dark colours of Reimbear stay as they are in dark mode', () => {
    const { theme, adjusted } = companyTheme({ ...NO_LOOK, primary: dark.primary, accent: dark.link })
    expect(theme.colors.dark).toMatchObject({ primary: dark.primary, onPrimary: dark.onPrimary, link: dark.link })
    expect(adjusted.filter(({ mode }) => mode === 'dark')).toEqual([])
  })

  test('one colour can be chosen without the other', () => {
    const main = companyTheme({ ...NO_LOOK, primary: '#0f5c5c' }).theme.colors.light
    expect(main).toEqual({ ...light, primary: '#0f5c5c' })
    const accent = companyTheme({ ...NO_LOOK, accent: '#0f5c5c' }).theme.colors.light
    expect(accent).toEqual({ ...light, link: '#0f5c5c', highlight: accent.highlight })
  })

  test('the theme carries the name of the company, and the default theme is not changed', () => {
    const before = structuredClone(reimbearTheme)
    const { theme } = companyTheme({ ...NO_LOOK, name: 'Acme', primary: '#0f5c5c', accent: '#e8833a' })
    expect(theme.name).toBe('Acme')
    expect(reimbearTheme).toEqual(before)
  })
})

describe('parseLook', () => {
  const LOOK = {
    name: 'Acme',
    primary: '#0f5c5c',
    accent: '#E8833A',
    welcome: 'Welcome to Acme.\nAsk Mia for help.',
    footer: 'Acme AG, Bern',
    showBear: false,
  }

  /** The refusal of a value. */
  function refusal(value: unknown): LookRefused {
    try {
      parseLook(value)
    } catch (error) {
      if (error instanceof LookRefused) return error
      throw error
    }
    throw new Error('the look was accepted')
  }

  test('a complete look is read as it is', () => {
    expect(parseLook(LOOK)).toEqual(LOOK)
    expect(parseLook(JSON.parse(JSON.stringify(NO_LOOK)))).toEqual(NO_LOOK)
  })

  test.each(['primary', 'accent'])('%s is a 6-digit hex colour', (field) => {
    for (const value of ['red', '#fff', '#ffffff80', 'ffffff', '#ffffff\n', '', 0, undefined, ['#ffffff']]) {
      expect(refusal({ ...LOOK, [field]: value }).field).toBe(field)
    }
  })

  test.each(['welcome', 'footer'])('%s has 1 to 300 characters', (field) => {
    expect(parseLook({ ...LOOK, [field]: 'é'.repeat(300) })).toMatchObject({ [field]: 'é'.repeat(300) })
    expect(parseLook({ ...LOOK, [field]: '😀'.repeat(300) })).toMatchObject({ [field]: '😀'.repeat(300) })
    for (const value of ['a'.repeat(301), '', ' \n ', 5, undefined]) {
      expect(refusal({ ...LOOK, [field]: value }).field).toBe(field)
    }
  })

  test.each(['name', 'welcome', 'footer'])('%s holds nothing invisible', (field) => {
    for (const hidden of ['\u0000', '\t', '\u200b', '\u202e', '\u2028', '\ufeff', '\u2800', '\ud800']) {
      expect(refusal({ ...LOOK, [field]: `Ac${hidden}me` }).field).toBe(field)
    }
  })

  test('a name is one line of 1 to 200 characters without a web address', () => {
    expect(parseLook({ ...LOOK, name: 'a'.repeat(200) }).name).toHaveLength(200)
    for (const name of ['', '  ', 'a'.repeat(201), 'Acme\nBern', 'https://acme.example', 5, undefined]) {
      expect(refusal({ ...LOOK, name }).field).toBe('name')
    }
  })

  test('a name is trimmed and composed, as the other names people choose', () => {
    expect(parseLook({ ...LOOK, name: ' Cafe\u0301 ' }).name).toBe('Caf\u00e9')
  })

  test('the bear is shown or not', () => {
    for (const showBear of [null, 'true', 1, undefined]) expect(refusal({ ...LOOK, showBear }).field).toBe('showBear')
  })

  test('an unknown field is refused, by its name', () => {
    expect(refusal({ ...LOOK, css: 'body {}' }).field).toBe('css')
    expect(refusal(JSON.parse(`{"__proto__": {}, ${JSON.stringify(LOOK).slice(1)}`)).field).toBe('__proto__')
  })

  test('a field that is missing is refused, not taken as empty', () => {
    const { footer, ...rest } = LOOK
    expect(refusal(rest).field).toBe('footer')
  })

  test('what is not an object is refused', () => {
    for (const value of [null, undefined, 'look', 5, [], [LOOK]]) expect(refusal(value).field).toBeNull()
  })

  test('the message never holds what was typed', () => {
    expect(refusal({ ...LOOK, primary: 'typed' }).message).not.toContain('typed')
    expect(refusal({ ...LOOK, typed: 1 }).message).not.toContain('typed')
  })
})
