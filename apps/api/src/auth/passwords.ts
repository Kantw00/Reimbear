import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

export const PASSWORD_MIN_LENGTH = 12
export const PASSWORD_MAX_LENGTH = 256

type Cost = {
  /** In KiB. */
  memory: number
  passes: number
  parallelism: number
}

/** What a new password is hashed with. A password stored with less is hashed again: see `needsRehash`. */
const CURRENT: Cost = { memory: 32_768, passes: 3, parallelism: 1 }
/** The most work that a stored value can ask for, so that an altered row cannot take the server down. */
const LIMIT: Cost = { memory: 1_048_576, passes: 10, parallelism: 4 }
const SALT_BYTES = 16
const TAG_BYTES = 32

/** Hashed against when there is no stored password. */
const DUMMY_SALT = Buffer.alloc(SALT_BYTES)

const STORED = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/

const argon2Async = promisify(argon2)

/** Hashes a password with Argon2id for storage, as a PHC string that carries its parameters and its salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const tag = await argon2id(password, salt, CURRENT)
  const { memory, passes, parallelism } = CURRENT
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${unpadded(salt)}$${unpadded(tag)}`
}

/**
 * Tells whether a password is the stored one. Give `null` when there is no stored password, for example because the
 * address is unknown: the answer is false, after the same work, so the time it takes does not tell the two apart.
 *
 * A stored value that `hashPassword` could not have written, or that asks for more work than the limit or less than
 * Argon2 accepts, is refused without hashing.
 */
export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  if (stored === null) {
    await argon2id(password, DUMMY_SALT, CURRENT)
    return false
  }
  const read = parse(stored)
  if (!read || read.salt.length !== SALT_BYTES || read.tag.length !== TAG_BYTES || !isUsable(read.cost)) return false
  return timingSafeEqual(await argon2id(password, read.salt, read.cost), read.tag)
}

/** Tells whether a cost is one that Argon2 accepts (RFC 9106, section 3.1) and stays within the limit. */
function isUsable({ memory, passes, parallelism }: Cost): boolean {
  return (
    parallelism >= 1 &&
    parallelism <= LIMIT.parallelism &&
    passes >= 1 &&
    passes <= LIMIT.passes &&
    memory >= 8 * parallelism &&
    memory <= LIMIT.memory
  )
}

/** Tells whether a password was stored with less work than today, and should be hashed again at the next sign-in. */
export function needsRehash(stored: string): boolean {
  const cost = parse(stored)?.cost
  return !cost || cost.memory < CURRENT.memory || cost.passes < CURRENT.passes
}

/** Says why a new password is refused, or null if it is accepted. Characters are counted, not bytes. */
export function passwordProblem(password: string, email: string): 'too-short' | 'too-long' | 'is-email' | null {
  const normalized = password.normalize('NFKC')
  const length = [...normalized].length
  if (length < PASSWORD_MIN_LENGTH) return 'too-short'
  if (length > PASSWORD_MAX_LENGTH) return 'too-long'
  if (normalized.toLowerCase() === email.normalize('NFKC').toLowerCase()) return 'is-email'
  return null
}

/** The password is normalised first: keyboards do not all write an accented letter with the same characters. */
function argon2id(password: string, salt: Buffer, cost: Cost): Promise<Buffer> {
  const message = Buffer.from(password.normalize('NFKC'), 'utf8')
  return argon2Async('argon2id', { message, nonce: salt, tagLength: TAG_BYTES, ...cost })
}

function parse(stored: string): { cost: Cost; salt: Buffer; tag: Buffer } | null {
  const [, memory, passes, parallelism, salt, tag] = STORED.exec(stored) ?? []
  if (!salt || !tag) return null
  return {
    cost: { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) },
    salt: Buffer.from(salt, 'base64'),
    tag: Buffer.from(tag, 'base64'),
  }
}

function unpadded(bytes: Buffer): string {
  return bytes.toString('base64').replaceAll('=', '')
}
