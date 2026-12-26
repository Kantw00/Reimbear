import { describe, expect, test } from 'vitest'
import { basicLatinText, swissText } from '../src/text.ts'

/** The 72 characters of the basic set, chapter 1.4 of EPC132-08. */
const BASIC = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/-?:().,'+"

describe('the basic Latin set of SEPA', () => {
  test('keeps what the set allows', () => {
    expect(basicLatinText(BASIC, 140)).toBe(BASIC)
  })

  test.each([
    ['é', 'e'],
    ['Zoë Müller-Åström', 'Zoe Muller-Astrom'],
    // The same letter written as an e and a combining accent.
    ['Rene\u0301', 'Rene'],
    ['Łukasz Żółć', 'Lukasz Zolc'],
    ['Straße', 'Strasse'],
    ['Ærø Œuvre', 'AEro OEuvre'],
    ['Đorđe', 'Dorde'],
    ['Ștefan Țepeș', 'Stefan Tepes'],
    ['½ m²', '1/2 m2'],
    ['Δημήτρης Παπαδόπουλος', 'Dimitris Papadopoulos'],
    ['ΠΑΠΑΔΟΠΟΥΛΟΣ', 'PAPADOPOULOS'],
    ['Мария Щерева', 'Maria Shtereva'],
    ['Георги Йорданов', 'Georgi Yordanov'],
  ])('writes %s as %s', (text, expected) => {
    expect(basicLatinText(text, 140)).toBe(expected)
  })

  // Chapter 6.2 of EPC217-08 gives the replacements of these four.
  test.each([
    ['12 €', '12 E'],
    ['a@b', 'a(at)b'],
    ['Smith & Sons', 'Smith + Sons'],
    ['a_b', 'a-b'],
  ])('writes %s as %s, as the EPC recommends', (text, expected) => {
    expect(basicLatinText(text, 140)).toBe(expected)
  })

  test('puts a dot where there is no equivalent', () => {
    expect(basicLatinText('<b>', 140)).toBe('.b.')
    expect(basicLatinText('Taxi 🚕', 140)).toBe('Taxi .')
    expect(basicLatinText('王伟', 140)).toBe('..')
    expect(basicLatinText('a\u0000b\u0007c', 140)).toBe('a.b.c')
    expect(basicLatinText('a\ud800b', 140)).toBe('a.b')
  })
})

describe('the wider set of Switzerland', () => {
  test('keeps the accents, the signs and the euro', () => {
    const text = 'Zoë Müller-Åström, Łukasz, Ștefan & <Söhne> "12 €" @_[]{}~'
    expect(swissText(text, 140)).toBe(text)
  })

  test('keeps an accent that stands alone', () => {
    expect(swissText('´ a´ `b', 140)).toBe('´ a´ `b')
  })

  test('composes accents, because the set has no combining ones', () => {
    expect(swissText('Rene\u0301', 140)).toBe('René')
  })

  test('replaces what the set lacks', () => {
    expect(swissText('“Café” – l’été…', 140)).toBe(`"Café" - l'été...`)
    expect(swissText('Nguyễn', 140)).toBe('Nguyen')
    expect(swissText('Παπαδόπουλος', 140)).toBe('Papadopoulos')
    expect(swissText('Taxi 🚕\u0000\u0085', 140)).toBe('Taxi ...')
  })
})

describe.each([
  ['basic', basicLatinText],
  ['Swiss', swissText],
])('the %s text', (_, convert) => {
  test('uses single plain spaces only, and none at the ends', () => {
    expect(convert('  a\t\r\nb\u00a0\u2003c \n', 140)).toBe('a b c')
  })

  test('drops invisible characters, such as marks of the writing direction', () => {
    expect(convert('a\u200f\u202eb\u00ad\ufeffc', 140)).toBe('abc')
    expect(convert('\u200b\u200e \n', 140)).toBe('')
  })

  test('writes Arabic and Hebrew letters as dots', () => {
    expect(convert('محمد', 140)).toBe('....')
    expect(convert('דוד', 140)).toBe('...')
  })

  test.each(['O´Brien', 'O`Brien', 'O’Brien', "O'Brien"])('writes %s with an apostrophe', (name) => {
    expect(convert(name, 140)).toBe("O'Brien")
    expect(convert(`Anna ${name.toUpperCase()}`, 140)).toBe("Anna O'BRIEN")
  })

  test('writes an apostrophe between letters with accents too', () => {
    expect(convert('D´Angelo dell’E\u0301', 140)).toMatch(/^D'Angelo dell'[EÉ]$/)
  })

  test('is cut after the conversion, and does not end with a space', () => {
    expect(convert('x'.repeat(300), 70)).toBe('x'.repeat(70))
    expect(convert(`${'x'.repeat(69)} yz`, 70)).toBe('x'.repeat(69))
    // One character becomes three.
    expect(convert('…'.repeat(50), 70)).toBe('.'.repeat(70))
  })
})
