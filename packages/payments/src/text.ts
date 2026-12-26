/**
 * The basic Latin set, the only one that every bank of the SEPA supports. Chapter 1.4 of EPC132-08, 2025 version 1.0:
 * https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-10/EPC132-08%20SCT%20C2PSP%20IG%202025%20V1.0.pdf
 */
const BASIC_LATIN = /^[A-Za-z0-9/?:().,'+ -]$/

/**
 * The set of the Swiss Payment Standards 2026, chapter 3.1: the printable characters of Basic Latin, Latin-1 and Latin
 * Extended-A, and five more.
 * https://www.six-group.com/dam/download/banking-services/standardization/sps/ig-credit-transfer-sps-2026-en.pdf
 */
const SWISS = /^[\u0020-\u007e\u00a1-\u00ac\u00ae-\u017f\u0218-\u021b\u20ac]$/

/**
 * What to write for a character that a set lacks and that is not a letter with an accent: pairs of the character and
 * its replacement. The four signs of the first line come from chapter 6.2 of EPC217-08, version 1.1. Greek follows
 * ISO 843 without its accents, on which that document bases its own table. Cyrillic follows the Bulgarian law on
 * transliteration, so that a name reads as it does in a passport.
 * https://www.europeanpaymentscouncil.eu/sites/default/files/KB/files/EPC217-08%20Draft%20Best%20Practices%20SEPA%20Requirements%20for%20Character%20Set%20v1.1.pdf
 */
const EQUIVALENTS = new Map(
  [
    '€ E|@ (at)|& +|_ -',
    "[ (|{ (|] )|} )|; ,|\" '|` '|\\ /",
    '‘ \'|’ \'|‚ \'|′ \'|“ "|” "|„ "|« "|» "|‐ -|‑ -|‒ -|– -|— -|− -|… ...|⁄ /',
    'ß ss|ẞ SS|æ ae|œ oe|ø o|đ d|ð d|þ th|ł l|ı i|ħ h|ŋ n|ŧ t',
    'α a|β v|γ g|δ d|ε e|ζ z|η i|θ th|ι i|κ k|λ l|μ m|ν n|ξ x|ο o|π p|ρ r|σ s|ς s|τ t|υ y|φ f|χ ch|ψ ps|ω o',
    'а a|б b|в v|г g|д d|е e|ж zh|з z|и i|й y|к k|л l|м m|н n|о o|п p|р r|с s|т t|у u|ф f|х h|ц ts|ч ch|ш sh',
    'щ sht|ъ a|ь y|ю yu|я ya',
  ].flatMap((line) => line.split('|').map((pair) => pair.split(' ') as [string, string])),
)

/** Writes a text with the basic Latin set, for payments in euros, and cuts it to a length. */
export function basicLatinText(text: string, length: number): string {
  return convert(text, BASIC_LATIN, length)
}

/** Writes a text with the wider set of the Swiss banks, for payments in francs, and cuts it to a length. */
export function swissText(text: string, length: number): string {
  return convert(text, SWISS, length)
}

function convert(text: string, allowed: RegExp, length: number): string {
  const readable = text
    .normalize('NFC')
    // Marks of the writing direction, joiners and variation selectors: nothing is lost without them.
    .replace(/\p{Cf}|\p{Variation_Selector}/gu, '')
    .replace(/\s+/gu, ' ')
    // Accents that people type for an apostrophe: O´Brien, D`Angelo.
    .replace(/(?<=[\p{L}\p{M}])[´`’](?=\p{L})/gu, "'")
    // Two letters that sound as one: Παπαδόπουλος is Papadopoulos, and Мария is Maria.
    .replace(/(?<=[αεο])[υύ]/giu, (letter) => (isCapital(letter) ? 'U' : 'u'))
    .replace(/(?<=и)я(?!\p{L})/giu, (letter) => (isCapital(letter) ? 'A' : 'a'))
  const converted = Array.from(readable, (character) => convertCharacter(character, allowed)).join('')
  return converted.replace(/ +/g, ' ').trim().slice(0, length).trimEnd()
}

function convertCharacter(character: string, allowed: RegExp): string {
  if (allowed.test(character)) return character
  const equivalent = equivalentOf(character)
  if (equivalent !== undefined) return onlyAllowed(equivalent, allowed)
  // Takes the accents off, and opens what stands for several characters, such as the ligature ﬁ.
  const parts = character.normalize('NFKD').replace(/\p{M}/gu, '')
  if (parts === character) return '.'
  return Array.from(parts, (part) => onlyAllowed(equivalentOf(part) ?? part, allowed)).join('')
}

function equivalentOf(character: string): string | undefined {
  const exact = EQUIVALENTS.get(character)
  if (exact !== undefined) return exact
  const small = EQUIVALENTS.get(character.toLowerCase())
  if (small === undefined) return undefined
  // Æ is AE, as it is one letter for both. Щ is Sht, as at the start of a name.
  return /[ÆŒ]/.test(character) ? small.toUpperCase() : small.charAt(0).toUpperCase() + small.slice(1)
}

function onlyAllowed(text: string, allowed: RegExp): string {
  return Array.from(text, (character) => {
    if (allowed.test(character)) return character
    return character === '"' ? "'" : '.'
  }).join('')
}

function isCapital(letter: string): boolean {
  return letter !== letter.toLowerCase()
}
