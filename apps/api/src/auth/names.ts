const NAME_MAX_LENGTH = 200

/**
 * What cannot be seen by itself and that real names need. The variation selectors choose the form of a character, as in
 * Japanese family names, and the two joiners separate or join letters, as in Persian names. Emoji use both.
 */
const FORM_MARKS = /[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]|\u200C|\u200D/gu

/**
 * What else cannot be seen or breaks a line, also where Unicode counts it as a letter or a mark, such as the Hangul
 * fillers, and the empty Braille pattern. Such a name could look like another one, or like none.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u

/**
 * Reads a name that someone chose for a person, a company or an identity provider, or returns null. Names end in the
 * subject of emails, in exports and on the screens of other people, so a name is one line, without a web address that a
 * mail program would turn into a link.
 */
export function parseName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().normalize('NFC')
  const seen = name.replace(FORM_MARKS, '')
  if (seen.trim() === '' || INVISIBLE.test(seen) || seen.includes('://')) return null
  // Characters are counted as code points, as the database counts them.
  return [...name].length <= NAME_MAX_LENGTH ? name : null
}
