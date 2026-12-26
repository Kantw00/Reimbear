// Every runtime of the product has it. The package loads the types of no platform, so it declares what it uses.
declare const TextEncoder: new () => { encode(text: string): Uint8Array<ArrayBuffer> }

export function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text)
}

// The bytes 0x80 to 0x9F of https://encoding.spec.whatwg.org/#windows-1252. A space marks the five that stand for
// nothing. All the other bytes are the characters of the same number.
const HIGH = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ'
const BYTES = new Map<string, number>()
for (let byte = 0; byte < 256; byte++) {
  if (byte < 0x80 || byte > 0x9f) BYTES.set(String.fromCharCode(byte), byte)
  else if (HIGH[byte - 0x80] !== ' ') BYTES.set(HIGH[byte - 0x80] as string, byte)
}

// The letters of the languages of the covered countries, and the signs, that Unicode does not decompose.
const CLOSEST: Readonly<Record<string, string>> = {
  Đ: 'D',
  đ: 'd',
  Ħ: 'H',
  ħ: 'h',
  ı: 'i',
  Ł: 'L',
  ł: 'l',
  Ŋ: 'N',
  ŋ: 'n',
  Ŧ: 'T',
  ŧ: 't',
  ẞ: 'ß',
  '\u2010': '-',
  '\u2044': '/',
  '\u2212': '-',
}

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

/**
 * The text with only characters that Windows-1252 has. Another character becomes its closest letter (`ł` is `l`, `ő` is
 * `o`), else a question mark: one for what a reader sees as one character, such as an emoji made of several.
 */
export function toWindows1252Text(text: string): string {
  const composed = text.normalize('NFC')
  if (isWindows1252(composed)) return composed
  return Array.from(graphemes.segment(composed), ({ segment }) => {
    if (isWindows1252(segment)) return segment
    return Array.from(segment, closest).join('') || '?'
  }).join('')
}

/** The bytes of a text that `toWindows1252Text` has prepared. */
export function encodeWindows1252(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(text, (char) => BYTES.get(char) ?? 0x3f)
}

function isWindows1252(text: string): boolean {
  return Array.from(text).every((char) => BYTES.has(char))
}

function closest(char: string): string {
  if (BYTES.has(char)) return char
  const letters = Array.from(char.normalize('NFKD').replace(/\p{M}/gu, ''), (part) => CLOSEST[part] ?? part).join('')
  return isWindows1252(letters) ? letters : ''
}
