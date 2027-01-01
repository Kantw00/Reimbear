import { expect, test } from 'vitest'
import { distanceText, EXAMPLE, kilometresText, LIMITS, LONGEST, metresOf, readDistance, SHORTEST } from './distance.ts'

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

test.each([
  ['100', 10_000],
  [' 30.25 ', 3_025],
  ['30,2', 3_020],
  ['0.1', 10],
  ['1’250', 125_000],
  ['1 250,5', 125_050],
  ['12427', 1_242_700],
])('%s miles are %i hundredths', (typed, hundredthsOfMile) => {
  expect(readDistance(typed, 'mile')).toMatchObject({ hundredthsOfMile })
})

test.each([
  ...['', 'far', '-5', '0', '0.09', '12427.01', '48.'],
  // In the United States 1,250 is more than a thousand, and elsewhere a little more than one.
  ...['1,250', '1.250', '12.345', '1,250.5'],
])('"%s" is not a distance in miles', (typed) => {
  expect(readDistance(typed, 'mile')).toBeNull()
})

test('in kilometres nothing is read as miles', () => {
  expect(readDistance('48.5', 'km')).toEqual({ metres: 48_500 })
  expect(readDistance('far', 'km')).toBeNull()
})

test.each([...(['de-DE', 'de-CH', 'en-GB', 'fr-FR', 'it-IT'] as const)])(
  'each distance in miles that the page writes is read back in %s',
  (locale) => {
    for (const distance of Object.values(LIMITS.mile)) {
      expect(readDistance(distanceText(distance, locale), 'mile')).toEqual(distance)
    }
    expect(distanceText(LIMITS.mile.most, locale)).toBe('12427')
  },
)

test('a distance that is known is read back as it is, below what a person can type too', () => {
  // A draft of 1.5 km, and a way of 100 m, in a company that counts in miles since.
  const draft = { metres: 1_500, hundredthsOfMile: 93 }
  const way = { metres: 100, hundredthsOfMile: 6 }
  expect(readDistance('0,93', 'mile', [way, draft])).toEqual(draft)
  expect(readDistance('0.06', 'mile', [way, draft])).toEqual(way)
  expect(readDistance('0.06', 'mile', [draft])).toBeNull()
  // 93 hundredths of a mile are 1,496.69 metres.
  expect(readDistance('0.93', 'mile', [way])).toEqual({ metres: 1_497, hundredthsOfMile: 93 })
})

test('what the server does not take is refused, even if it was measured', () => {
  expect(readDistance('0.03', 'mile', [{ metres: 50, hundredthsOfMile: 3 }])).toBeNull()
  expect(readDistance('0.05', 'km', [{ metres: 50 }])).toBeNull()
  // Twice 12,000 km.
  expect(readDistance('24000', 'km', [{ metres: 24_000_000 }])).toBeNull()
})
