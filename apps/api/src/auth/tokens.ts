import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Makes a token for a session, an invitation or a link in an email. The token goes to the person and is never
 * stored or logged. Only its hash is stored, so reading the database gives no token that works.
 */
export function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashToken(token) }
}

/** The SHA-256 of the token's text. A token is random, so it needs neither a salt nor a slow hash. */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}

/** Compares two secrets in a time that depends on neither their content nor where they differ. */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(hashToken(a), hashToken(b))
}
