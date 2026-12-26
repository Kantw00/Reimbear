import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { decryptSecret, deriveKey, encryptSecret } from '../crypto/secrets.ts'

// Time-based one-time passwords (RFC 6238), with the parameters that every authenticator app supports.

const ISSUER = 'Reimbear'
const SECRET_BYTES = 20
const DIGITS = 6
const PERIOD_SECONDS = 30
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function newTotpSecret(): Buffer {
  return randomBytes(SECRET_BYTES)
}

/** Writes bytes in the base32 of RFC 4648, without padding, which is how authenticator apps read a secret. */
export function base32Encode(bytes: Buffer): string {
  const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{1,5}/g) ?? []).map((group) => BASE32.charAt(Number.parseInt(group.padEnd(5, '0'), 2))).join('')
}

/** Reads what `base32Encode` writes, in upper or lower case. Throws for anything else. */
export function base32Decode(text: string): Buffer {
  const upper = text.toUpperCase()
  const bits = Array.from(upper, (character) => BASE32.indexOf(character).toString(2).padStart(5, '0')).join('')
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((group) => Number.parseInt(group, 2)))
  // Encoding again tells whether the text had other characters, a length that no bytes give, or bits left over.
  if (base32Encode(bytes) !== upper) throw new Error('The text is not base32')
  return bytes
}

/** The code for one value of the counter (RFC 4226). */
export function hotp(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8)
  message.writeBigInt64BE(BigInt(counter))
  const digest = createHmac('sha1', secret).update(message).digest()
  // The last four bits say where to read 31 bits in the digest.
  const value = digest.readUInt32BE(digest.readUInt8(digest.length - 1) & 0x0f) & 0x7fffffff
  return String(value % 10 ** DIGITS).padStart(DIGITS, '0')
}

/**
 * Checks a code against the step of 30 seconds at `now` (in milliseconds), the one before and the one after, since
 * clocks differ. Returns the step it belongs to, or null.
 *
 * `lastStep` is the step of the last code this person used. A code of that step or of an older one is refused, so
 * that a code seen over a shoulder does not work a second time. The caller stores the step that is returned.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  options: { now?: number; lastStep?: number } = {},
): number | null {
  const { now = Date.now(), lastStep = -1 } = options
  if (!/^[0-9]{6}$/.test(code)) return null
  const typed = Buffer.from(code)
  const current = Math.floor(now / 1000 / PERIOD_SECONDS)
  let matched: number | null = null
  // All three are always compared, so the time taken does not tell which one matched.
  for (const step of [current - 1, current, current + 1]) {
    const same = timingSafeEqual(Buffer.from(hotp(secret, step)), typed)
    if (same && step > lastStep) matched = step
  }
  return matched
}

/** The address that an authenticator app reads from the QR code. It holds the secret: never log it. */
export function totpUri(secret: Buffer, account: string): string {
  const parameters = `issuer=${ISSUER}&algorithm=SHA1&digits=${DIGITS}&period=${PERIOD_SECONDS}`
  return `otpauth://totp/${ISSUER}:${encodeURIComponent(account)}?secret=${base32Encode(secret)}&${parameters}`
}

/** Encrypts a secret for storage. It opens only for the person it was sealed for. */
export function sealTotpSecret(masterKey: Buffer, userId: string, secret: Buffer): string {
  return encryptSecret(deriveKey(masterKey, 'totp'), secret.toString('base64'), `totp:${userId}`)
}

/** Decrypts what `sealTotpSecret` returned. Throws if it was sealed for someone else. */
export function openTotpSecret(masterKey: Buffer, userId: string, stored: string): Buffer {
  return Buffer.from(decryptSecret(deriveKey(masterKey, 'totp'), stored, `totp:${userId}`), 'base64')
}
