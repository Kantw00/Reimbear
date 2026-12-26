import { expect, test } from 'vitest'
import { writePercent } from './percent.ts'

test('a rate has the mark of the country, and a space before the sign where it is usual', () => {
  const plain = (text: string) => text.replace(/\s/g, ' ')
  expect(plain(writePercent(810, 'de-CH'))).toBe('8.1%')
  expect(plain(writePercent(810, 'de-AT'))).toBe('8,1 %')
  expect(plain(writePercent(810, 'fr-FR'))).toBe('8,1 %')
  expect(plain(writePercent(2_000, 'en-GB'))).toBe('20%')
})
