import { createHmac, randomBytes } from 'node:crypto'

/** 32 characters, without I, L, O and U, which are easily misread. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODES = 10
const CODE_LENGTH = 16

/** Makes the codes that replace the second factor when a phone is lost, each with 80 random bits. */
export function newRecoveryCodes(): string[] {
  return Array.from({ length: CODES }, () => {
    // 256 is a multiple of 32, so the last five bits of a random byte give each character the same chance.
    const code = Array.from(randomBytes(CODE_LENGTH), (byte) => ALPHABET.charAt(byte & 31)).join('')
    return code.replace(/.{4}(?=.)/g, '$&-')
  })
}

/**
 * The form in which a recovery code is stored and looked up: its HMAC-SHA256 under `key`, which is
 * `deriveKey(masterKey, 'recovery-code')`. The case, the hyphens and the spaces of what was typed do not matter.
 */
export function hashRecoveryCode(key: Buffer, code: string): Buffer {
  return createHmac('sha256', key).update(code.replace(/[\s-]/g, '').toUpperCase(), 'utf8').digest()
}
