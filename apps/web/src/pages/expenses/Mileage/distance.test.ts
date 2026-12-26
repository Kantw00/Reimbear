import { expect, test } from 'vitest'
import { kilometresText, metresOf } from './distance.ts'

test.each([
  ['48', 48_000],
  [' 48.5 ', 48_500],
  ['48,5', 48_500],
  // Twelve kilometres, and never twelve thousand: in a distance, a point or a comma is a decimal mark.
  ['12.345', 12_345],
  ['12,345', 12_345],
  ['1.250', 1_250],
  ['1’250', 1_250_000],
  ["1'250", 1_250_000],
  ['1 250', 1_250_000],
  ['1\u00a0250,5', 1_250_500],
  ['12\u202f345.25', 12_345_250],
  ['0.1', 100],
  ['20000', 20_000_000],
])('%s km is %i metres', (typed, metres) => {
  expect(metresOf(typed)).toBe(metres)
})

test.each([
  ...['', 'far', '-5', '0', '0.05', '20001', '48.1234', '48.'],
  // Two marks: nobody can say what each of them means.
  ...['1.250,5', '1,250.5', '1.250.000', '12 34', '1 2500', "1 250'000"],
])('"%s" is not a distance', (typed) => {
  expect(metresOf(typed)).toBeNull()
})

test('a distance is written as a person types it', () => {
  expect(kilometresText(194_000)).toBe('194')
  expect(kilometresText(48_500)).toBe('48.5')
  expect(kilometresText(12_345)).toBe('12.345')
  expect(metresOf(kilometresText(1_234_567))).toBe(1_234_567)
})
