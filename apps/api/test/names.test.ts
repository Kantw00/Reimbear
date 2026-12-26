import { expect, test } from 'vitest'
import { parseName } from '../src/auth/names.ts'

test('a name is trimmed and composed, and keeps the letters and signs of every script', () => {
  expect(parseName('  Zoë Lefèvre-Müller ')).toBe('Zoë Lefèvre-Müller')
  expect(parseName('Zoe\u0308')).toBe('Zo\u00EB')
  for (const name of ['Σοφία', 'Иван Петров', "O'Neil & Söhne (Zürich) AG", '1/2: Café', '\u{1F43B}']) {
    expect(parseName(name)).toBe(name)
  }
})

test('a name keeps the marks and joiners that its script needs', () => {
  for (const name of [
    '\u8FBB\u{E0100}', // a Japanese family name, in the form that its owner writes
    '\u845B\uFE00',
    '\u0639\u0644\u06CC\u200C\u0631\u0636\u0627', // a Persian first name
    '\u{1F469}\u200D\u{1F373}\uFE0F',
  ]) {
    expect(parseName(name)).toBe(name)
  }
})

test('a name shows something, and no mark hides a web address in it', () => {
  for (const name of ['\u200D', '\uFE0F\u200C', '\u200D \u200D']) expect(parseName(name)).toBeNull()
  expect(parseName('https:\u200D//evil.test')).toBeNull()
})

test('a name has 1 to 200 characters, counted as the database counts them', () => {
  expect(parseName('\u{1F43B}'.repeat(200))).toBe('\u{1F43B}'.repeat(200))
  for (const name of ['a'.repeat(201), '', '   ', '\u00A0']) expect(parseName(name)).toBeNull()
})

test.each([
  ['a line feed', '\n'],
  ['a carriage return', '\r'],
  ['a tab', '\t'],
  ['a null character', '\u0000'],
  ['a next-line character', '\u0085'],
  ['a line separator', '\u2028'],
  ['a paragraph separator', '\u2029'],
  ['a zero-width space', '\u200B'],
  ['a right-to-left override', '\u202E'],
  ['a right-to-left mark', '\u200F'],
  ['a right-to-left isolate', '\u2067'],
  ['a word joiner', '\u2060'],
  ['a combining grapheme joiner', '\u034F'],
  ['a Mongolian variation selector', '\u180B'],
  ['a soft hyphen', '\u00AD'],
  ['a byte order mark', '\uFEFF'],
  ['a Hangul filler', '\u3164'],
  ['an empty Braille pattern', '\u2800'],
  ['half a character', '\uD800'],
])('a name with %s is refused', (_, character) => {
  expect(parseName(`Ada${character}Lovelace`)).toBeNull()
})

test('a name holds no web address, and is text', () => {
  expect(parseName('Win at https://evil.test')).toBeNull()
  for (const value of [undefined, null, 42, ['Ada'], { name: 'Ada' }]) expect(parseName(value)).toBeNull()
})
