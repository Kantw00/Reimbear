import { expect, test } from 'vitest'
import { fromOklch, toOklch } from '../src/oklch.ts'
import { seededColors } from './colors.ts'

// The primary colours of sRGB as CSS Color 4 gives them, https://www.w3.org/TR/css-color-4/#ok-lab
test.each([
  ['#ff0000', 0.628, 0.2577, 29.23],
  ['#00ff00', 0.8664, 0.2948, 142.5],
  ['#0000ff', 0.452, 0.3132, 264.05],
])('%s has its known lightness, chroma and hue', (color, lightness, chroma, hue) => {
  const oklch = toOklch(color)
  expect(oklch.lightness).toBeCloseTo(lightness, 3)
  expect(oklch.chroma).toBeCloseTo(chroma, 3)
  expect(oklch.hue).toBeCloseTo(hue, 1)
})

test('white and black are the ends of the lightness and have no chroma', () => {
  expect(toOklch('#ffffff').lightness).toBeCloseTo(1, 5)
  expect(toOklch('#ffffff').chroma).toBeCloseTo(0, 5)
  expect(toOklch('#000000')).toMatchObject({ lightness: 0, chroma: 0 })
})

test('a colour comes back as it was', () => {
  for (const color of ['#000000', '#ffffff', '#ffff00', '#00ffff', ...seededColors(1000)]) {
    expect(fromOklch(toOklch(color))).toBe(color)
  }
})

test('a colour that no screen shows loses chroma, and keeps its lightness and its hue', () => {
  const yellow = toOklch('#ffff00')
  const shown = toOklch(fromOklch({ ...yellow, lightness: 0.5 }))
  expect(shown.lightness).toBeCloseTo(0.5, 2)
  expect(Math.abs(shown.hue - yellow.hue)).toBeLessThan(2)
  expect(shown.chroma).toBeLessThan(yellow.chroma)
  expect(shown.chroma).toBeGreaterThan(0.09)
})

test.each(['#fff', 'red', '#ffffff80', ''])('%j is refused', (color) => {
  expect(() => toOklch(color)).toThrow('toOklch takes 6-digit hex colours')
})
