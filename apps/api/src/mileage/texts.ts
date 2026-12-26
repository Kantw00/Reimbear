import { parseName } from '../auth/names.ts'
import { ApiError } from '../errors.ts'

/**
 * Controls other than line breaks, and what cannot be seen or changes the direction. The joiners and the variation
 * selectors are let through, as in names: letters and emoji need them.
 */
const NOT_IN_A_NOTE =
  /(?!\n|\r|\u200C|\u200D|[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u

/** Reads a name on one line, of at most this many characters. */
export function nameWithin(value: string, longest: number): string {
  const name = parseName(value)
  if (name === null || [...name].length > longest) throw new ApiError(400, 'INVALID_REQUEST')
  return name
}

/** Reads a text of several lines, whose length the schema of the route limits. */
export function noteOf(value: string): string {
  if (value.trim() === '' || NOT_IN_A_NOTE.test(value)) throw new ApiError(400, 'INVALID_REQUEST')
  return value
}
