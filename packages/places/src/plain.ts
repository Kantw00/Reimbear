/** Letters that are no letter with an accent for Unicode, as people type them who do not have them. */
const LETTERS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ı: 'i',
}
const LETTER = new RegExp(`[${Object.keys(LETTERS).join('')}]`, 'g')

/** How the same letters are written in German and in the languages of the North when a keyboard lacks them. */
const SPELLED_OUT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ø: 'oe', å: 'aa' }

/** A name without case, accents and punctuation: `Saint-Étienne` and `saint etienne` become the same. */
export function plain(text: string): string {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(LETTER, (letter) => LETTERS[letter] ?? letter)
      .normalize('NFD')
      // The accents of our alphabet, and signs such as the ʻ of Hawaii. The marks of other scripts are part of a word.
      .replace(/[\u0300-\u036f\u02b0-\u02ff]/g, '')
      .normalize('NFC')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim()
  )
}

/** Every way in which a name can be typed: `Zürich` is `zurich` and `zuerich`. */
export function plainForms(name: string): string[] {
  const spelledOut = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[äöüøå]/g, (letter) => SPELLED_OUT[letter] ?? letter)
  return [...new Set([plain(name), plain(spelledOut)])].filter((form) => form !== '')
}
