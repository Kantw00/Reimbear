import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { customType } from 'drizzle-orm/pg-core'
import type { Tx } from '../db/client.ts'
import { canonicalUuid } from '../db/uuid.ts'

// This module must not import the schema, where `encryptedText` is meant to be used: the two would import each
// other.

const KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16
const VERSION = 'v1.'

/**
 * Derives the key for one purpose from the master key, with HKDF-SHA256. The master key itself encrypts and signs
 * nothing: each use has its own label, so a key that leaks, or a value made for one use, is worth nothing for
 * another. A label must never change, or what was stored under it can no longer be read.
 */
export function deriveKey(masterKey: Buffer, label: string): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), label, KEY_BYTES))
}

/**
 * Encrypts a secret for storage, with AES-256-GCM under a 32-byte key and a random nonce. The result is
 * `v1.<base64url of the nonce, the ciphertext and the tag>`, different at every call.
 *
 * `context` says where the value is stored, for example the table, the column and the row. It is not secret and is
 * not stored: it is authenticated with the ciphertext, and `decryptSecret` must be given the same one. A value
 * copied to another row or column therefore does not decrypt there.
 */
export function encryptSecret(key: Buffer, plain: string, context: string): string {
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return VERSION + Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString('base64url')
}

/**
 * Decrypts what `encryptSecret` returned. Throws if the value was altered, or is read with another key or another
 * context than the one it was encrypted with. No error repeats the stored value.
 */
export function decryptSecret(key: Buffer, stored: string, context: string): string {
  if (!stored.startsWith(VERSION)) throw new Error('The stored secret has an unknown format')
  const encoded = stored.slice(VERSION.length)
  const bytes = Buffer.from(encoded, 'base64url')
  // Decoding skips characters that are not base64url. Encoding again tells whether any were there.
  if (bytes.length < NONCE_BYTES + TAG_BYTES || bytes.toString('base64url') !== encoded) {
    throw new Error('The stored secret has an unknown format')
  }
  const tagStart = bytes.length - TAG_BYTES
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES })
  decipher.setAAD(Buffer.from(context, 'utf8'))
  decipher.setAuthTag(bytes.subarray(tagStart))
  let plain: Buffer
  try {
    plain = Buffer.concat([decipher.update(bytes.subarray(NONCE_BYTES, tagStart)), decipher.final()])
  } catch {
    // The cipher says the same for an altered value, another key and another context.
    throw new Error('The stored secret cannot be decrypted')
  }
  return plain.toString('utf8')
}

/**
 * Returns the key that encrypts the secrets of one company, such as bank details. `tx` must be a transaction of
 * that company, as `withCompany` gives it.
 *
 * The key is 32 random bytes, created the first time it is asked for. The database holds it only wrapped: encrypted
 * under a key derived from the master key, with the company as context, so the wrapped key of one company is
 * refused for another. `reimbear_app` may add a key and read it, never change or remove it, and two requests that
 * ask for a first key at the same moment get the same one: the second waits for the first, then reads its key.
 * That relies on the isolation level READ COMMITTED, where the second read sees what the other request committed.
 * A key created in a transaction that is rolled back is gone with it: use the key for what that transaction stores.
 *
 * Secrets under this key are encrypted and decrypted by the code that stores them, with `encryptSecret` and
 * `decryptSecret`. The column type `encryptedText` cannot do it: it has one key for all rows.
 */
export async function companyKey(tx: Tx, masterKey: Buffer, companyId: string): Promise<Buffer> {
  const company = canonicalUuid(companyId, 'The company id')
  const wrappingKey = deriveKey(masterKey, 'company-key')
  const read = async () => {
    const stored = await tx.execute<{ wrapped_key: string }>(
      sql`select wrapped_key from app.company_key where company_id = ${company}`,
    )
    return stored.rows[0]?.wrapped_key
  }
  let wrapped = await read()
  if (wrapped === undefined) {
    const candidate = randomBytes(KEY_BYTES).toString('base64url')
    // If another transaction is adding the key of this company, this waits for it and then adds nothing.
    await tx.execute(sql`
      insert into app.company_key (company_id, wrapped_key)
      values (${company}, ${encryptSecret(wrappingKey, candidate, company)})
      on conflict (company_id) do nothing`)
    wrapped = await read()
  }
  if (wrapped === undefined) throw new Error('The company key could not be read')
  return Buffer.from(decryptSecret(wrappingKey, wrapped, company), 'base64url')
}

/**
 * A text column that is encrypted in the database and clear in the code: Drizzle encrypts each value it writes
 * and decrypts each value it reads. `context` names the column, for example `sso_provider.oidc_config`, so that a
 * value copied from another column is refused.
 *
 * `getKey` is called when a value is written or read, never when the table is declared: tables are declared when
 * their module is loaded, before the configuration is read. It should return a key made with `deriveKey`.
 *
 * Limits:
 * - One key for the whole column, so this is for secrets under the master key only. Secrets under a company key
 *   are encrypted by the code that stores them. See `companyKey`.
 * - The column cannot be used in a filter, a join or a unique constraint. The same text encrypts differently each
 *   time, so `eq(column, value)` finds nothing.
 * - Only queries built from the column are decrypted. Raw SQL returns the stored form.
 */
export function encryptedText(getKey: () => Buffer, context: string) {
  return customType<{ data: string; driverData: string }>({
    dataType: () => 'text',
    toDriver: (plain) => encryptSecret(getKey(), plain, context),
    fromDriver: (stored) => decryptSecret(getKey(), stored, context),
  })
}
