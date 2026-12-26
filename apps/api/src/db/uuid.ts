const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Returns the UUID as PostgreSQL writes it back, in lower case, so that a value computed from an id before it is
 * stored matches the same value computed after it is read. Throws `<what> must be a UUID` for anything else,
 * including the other spellings that PostgreSQL accepts, such as a UUID in braces or without hyphens.
 */
export function canonicalUuid(value: string, what: string): string {
  if (!UUID.test(value)) throw new Error(`${what} must be a UUID`)
  return value.toLowerCase()
}
