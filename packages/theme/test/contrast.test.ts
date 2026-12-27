import { expect, test } from 'vitest'
import { contrast, reimbearTheme } from '../src/index.ts'

test.each(['light', 'dark'] as const)('%s text and buttons are readable', (mode) => {
  const c = reimbearTheme.colors[mode]
  expect(contrast(c.text, c.background)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(c.onPrimary, c.primary)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(c.textMuted, c.panel)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(c.link, c.background)).toBeGreaterThanOrEqual(4.5)
  // The quiet ground lies under selected rows, the current page of the navigation and neutral marks.
  for (const k of ['text', 'textMuted', 'link'] as const) {
    expect(contrast(c[k], c.highlight)).toBeGreaterThanOrEqual(4.5)
  }
  for (const k of ['success', 'warning', 'danger'] as const) {
    expect(contrast(c[k], c[`${k}Background`])).toBeGreaterThanOrEqual(4.5)
  }
})

test('contrast matches known values', () => {
  expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
  expect(contrast('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2)
})

test('contrast does not depend on the order or the letter case of the colours', () => {
  expect(contrast('#FFFFFF', '#777777')).toBe(contrast('#777777', '#FFFFFF'))
  expect(contrast('#ffc53d', '#2a1710')).toBe(contrast('#FFC53D', '#2A1710'))
})

test('a colour has a contrast of 1 with itself', () => expect(contrast('#4A3AA7', '#4A3AA7')).toBe(1))

test.each(['#FFF', '#FFFFFF80', 'FFFFFF', 'white', 'rgb(255, 255, 255)', ''])(
  'contrast refuses %j, which is not a 6-digit hex colour',
  (colour) => {
    expect(() => contrast(colour, '#000000')).toThrow('contrast takes 6-digit hex colours')
    expect(() => contrast('#000000', colour)).toThrow('contrast takes 6-digit hex colours')
  },
)

test('the quiet ground is comb in light mode, as the brand guidelines say', () => {
  expect(reimbearTheme.colors.light.highlight).toBe('#FFF1C9')
  expect(reimbearTheme.colors.dark.highlight).toBe('#3A2418')
})
