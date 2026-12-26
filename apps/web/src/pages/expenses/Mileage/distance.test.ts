import { expect, test } from 'vitest'
import { EXAMPLE, kilometresText, LONGEST, metresOf, SHORTEST } from './distance.ts'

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
  expect(kilometresText(194_000, 'de-CH')).toBe('194')
  expect(kilometresText(48_500, 'de-CH')).toBe('48.5')
  expect(kilometresText(48_500, 'de-DE')).toBe('48,5')
  expect(kilometresText(12_345, 'de-CH')).toBe('12.345')
  expect(metresOf(kilometresText(1_234_567, 'fr-FR'))).toBe(1_234_567)
})

test.each([
  ...(['de-DE', 'de-AT', 'de-CH', 'en-GB', 'en-CH', 'fr-FR', 'fr-BE', 'fr-CH', 'fr-LU', 'it-IT', 'it-CH'] as const),
])('each number of the message beside the field is read back in %s', (locale) => {
  for (const metres of [SHORTEST, EXAMPLE, 1_200_000, LONGEST]) {
    expect(metresOf(kilometresText(metres, locale))).toBe(metres)
  }
})
