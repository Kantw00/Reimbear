import { createHmac } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { integer, pgTable } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { companyKey, decryptSecret, deriveKey, encryptedText, encryptSecret } from '../src/crypto/secrets.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { withCompany } from '../src/db/with-company.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key as masterKey } from './valid-env.ts'

const A = '0193b3a0-7c1e-7000-8000-00000000000a'
const B = '0193b3a0-7c1e-7000-8000-00000000000b'
const C = '0193b3a0-7c1e-7000-8000-00000000000c'
const D = '0193b3a0-7c1e-7000-8000-00000000000d'
const E = '0193b3a0-7c1e-7000-8000-00000000000e'

const key = deriveKey(masterKey, 'test')
const stored = encryptSecret(key, 'CH93', 'iban:1')

// The column type is given a key that does not exist yet, as in the application, where tables are declared before
// the configuration is read.
let columnKey: Buffer | undefined
const secretText = encryptedText(() => {
  if (!columnKey) throw new Error('The key was read before any value was written or read')
  return columnKey
}, 'probe.secret')
const probe = pgTable('encrypted_text_probe', {
  id: integer('id').primaryKey(),
  secret: secretText('secret'),
})

let database: TestDatabase
let db: Db
let superDb: Db

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  superDb = createDb(database.superuserUrl)
  await superDb.execute(sql`create table public.encrypted_text_probe (id integer primary key, secret text)`)
  columnKey = deriveKey(masterKey, 'probe')
})

afterAll(async () => {
  await Promise.all([db, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

/** Changes one bit of the bytes behind a stored secret. `index` counts from the end when it is negative. */
function flipOneByte(secret: string, index = -1): string {
  const bytes = Buffer.from(secret.slice('v1.'.length), 'base64url')
  const position = index < 0 ? bytes.length + index : index
  bytes[position] = (bytes[position] ?? 0) ^ 1
  return `v1.${bytes.toString('base64url')}`
}

function keyOf(companyId: string): Promise<Buffer> {
  return withCompany(db, companyId, (tx) => companyKey(tx, masterKey, companyId))
}

/** Everything the database holds about the key of a company, as text. */
async function rawCompanyKeyRow(companyId: string): Promise<string> {
  const result = await superDb.execute(sql`select * from app.company_key where company_id = ${companyId}`)
  expect(result.rows).toHaveLength(1)
  return JSON.stringify(result.rows)
}

test('a derived key is HKDF-SHA256 of the master key, with the label as info', () => {
  // RFC 5869 by hand: extract with a salt of 32 zero bytes, then one round of expand.
  const extracted = createHmac('sha256', Buffer.alloc(32)).update(masterKey).digest()
  const expected = createHmac('sha256', extracted)
    .update(Buffer.concat([Buffer.from('company-key'), Buffer.from([1])]))
    .digest()
  expect(deriveKey(masterKey, 'company-key').equals(expected)).toBe(true)
})

test('each label gives its own 32-byte key, the same at every call', () => {
  const first = deriveKey(masterKey, 'company-key')
  expect(first).toHaveLength(32)
  expect(first.equals(deriveKey(masterKey, 'company-key'))).toBe(true)
  expect(first.equals(deriveKey(masterKey, 'audit-log'))).toBe(false)
  expect(first.equals(masterKey)).toBe(false)
})

test('the same secret encrypts differently and decrypts', () => {
  const [a, b] = [encryptSecret(key, 'CH93', 'iban:1'), encryptSecret(key, 'CH93', 'iban:1')]
  expect(a).not.toBe(b)
  expect(a).toMatch(/^v1\./)
  expect(decryptSecret(key, a, 'iban:1')).toBe('CH93')
})

test('a stored secret is a nonce, the ciphertext and a tag in base64url', () => {
  expect(stored).toMatch(/^v1\.[A-Za-z0-9_-]+$/)
  expect(Buffer.from(stored.slice(3), 'base64url')).toHaveLength(12 + Buffer.byteLength('CH93') + 16)
  expect(stored).not.toContain(Buffer.from('CH93').toString('base64url'))
})

test('an empty secret and a secret with characters outside ASCII decrypt', () => {
  for (const plain of ['', 'Zürich, 東京, 🐻']) {
    expect(decryptSecret(key, encryptSecret(key, plain, 'note:1'), 'note:1')).toBe(plain)
  }
})

test('an altered secret is refused', () => expect(() => decryptSecret(key, flipOneByte(stored), 'iban:1')).toThrow())

test('a secret is refused when its nonce, its ciphertext or its tag is altered', () => {
  for (const index of [0, 12, -16]) {
    expect(() => decryptSecret(key, flipOneByte(stored, index), 'iban:1')).toThrow('cannot be decrypted')
  }
})

test('a secret moved to another context is refused', () => expect(() => decryptSecret(key, stored, 'iban:2')).toThrow())

test('a secret is refused under another key', () => {
  expect(() => decryptSecret(deriveKey(masterKey, 'other'), stored, 'iban:1')).toThrow('cannot be decrypted')
})

test('a value that is not a stored secret is refused, without being repeated in the error', () => {
  const refusal = (value: string) => {
    try {
      decryptSecret(key, value, 'iban:1')
    } catch (error) {
      return String(error)
    }
    throw new Error('The value was accepted')
  }
  const notSecrets = ['CH93-plain-text', `v2.${stored.slice(3)}`, 'v1.', 'v1.c2hvcnQ', `${stored}=`, `${stored}!`]
  for (const value of notSecrets) {
    expect(refusal(value)).not.toContain(value)
  }
})

test('each company has its own key, stored only in wrapped form', async () => {
  const [a, b] = [await keyOf(A), await keyOf(B)]
  expect(a.equals(b)).toBe(false)
  expect(await rawCompanyKeyRow(A)).not.toContain(a.toString('base64url'))
  const [first, second] = await Promise.all([keyOf(C), keyOf(C)])
  expect(first.equals(second)).toBe(true)
})

test('a company key has 32 bytes and stays the same', async () => {
  const first = await keyOf(D)
  expect(first).toHaveLength(32)
  expect((await keyOf(D)).equals(first)).toBe(true)
  expect((await keyOf(D.toUpperCase())).equals(first)).toBe(true)
})

test('twelve concurrent first uses return one key', async () => {
  const company = '0193b3a0-7c1e-7000-8000-0000000000c2'
  const keys = await Promise.all(Array.from({ length: 12 }, () => keyOf(company)))
  expect(new Set(keys.map((each) => each.toString('hex'))).size).toBe(1)
})

test('a company key is wrapped under a key derived from the master key, for that company alone', async () => {
  const a = await keyOf(A)
  const { rows } = await superDb.execute<{ wrapped_key: string }>(
    sql`select wrapped_key from app.company_key where company_id = ${A}`,
  )
  const wrapped = rows[0]?.wrapped_key ?? ''
  expect(Buffer.from(decryptSecret(deriveKey(masterKey, 'company-key'), wrapped, A), 'base64url').equals(a)).toBe(true)
  expect(() => decryptSecret(masterKey, wrapped, A)).toThrow()
})

test('the wrapped key of another company, copied over, is refused', async () => {
  await keyOf(A)
  await keyOf(E)
  await superDb.execute(sql`update app.company_key
    set wrapped_key = (select wrapped_key from app.company_key where company_id = ${A})
    where company_id = ${E}`)
  await expect(keyOf(E)).rejects.toThrow('cannot be decrypted')
})

test('a company cannot create or read the key of another company', async () => {
  const other = '0193b3a0-7c1e-7000-8000-0000000000f1'
  await expect(withCompany(db, A, (tx) => companyKey(tx, masterKey, other))).rejects.toMatchObject({
    cause: { code: '42501' },
  })
  await keyOf(B)
  const visible = await withCompany(db, A, (tx) => tx.execute(sql`select company_id from app.company_key`))
  expect(visible.rows).toEqual([{ company_id: A }])
})

test('a company key is refused for an id that is not a UUID', async () => {
  await expect(withCompany(db, A, (tx) => companyKey(tx, masterKey, 'not-a-uuid'))).rejects.toThrow(
    'The company id must be a UUID',
  )
})

test('the app cannot change or remove a company key', async () => {
  await keyOf(A)
  await expect(
    withCompany(db, A, (tx) => tx.execute(sql`update app.company_key set wrapped_key = 'v1.x'`)),
  ).rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(withCompany(db, A, (tx) => tx.execute(sql`delete from app.company_key`))).rejects.toMatchObject({
    cause: { code: '42501' },
  })
})

test('declaring an encrypted column does not read its key', () => {
  let reads = 0
  const column = encryptedText(() => {
    reads++
    return key
  }, 'declared.secret')
  pgTable('declared', { secret: column('secret').notNull() })
  expect(reads).toBe(0)
})

test('an encrypted column stores a secret and returns the clear text', async () => {
  const inserted = await superDb.insert(probe).values({ id: 1, secret: 'client-secret-1' }).returning()
  expect(inserted).toEqual([{ id: 1, secret: 'client-secret-1' }])
  const raw = await superDb.execute<{ secret: string }>(sql`select secret from encrypted_text_probe where id = 1`)
  const storedValue = raw.rows[0]?.secret ?? ''
  expect(storedValue).toMatch(/^v1\./)
  expect(decryptSecret(deriveKey(masterKey, 'probe'), storedValue, 'probe.secret')).toBe('client-secret-1')
  expect(await superDb.select().from(probe).where(eq(probe.id, 1))).toEqual(inserted)
})

test('an encrypted column encrypts again on update and leaves null alone', async () => {
  await superDb.insert(probe).values({ id: 2, secret: 'before' })
  const read = () =>
    superDb.execute<{ secret: string | null }>(sql`select secret from encrypted_text_probe where id = 2`)
  const before = (await read()).rows[0]?.secret
  await superDb.update(probe).set({ secret: 'after' }).where(eq(probe.id, 2))
  const after = (await read()).rows[0]?.secret
  expect(after).toMatch(/^v1\./)
  expect(after).not.toBe(before)
  expect(await superDb.select({ secret: probe.secret }).from(probe).where(eq(probe.id, 2))).toEqual([
    { secret: 'after' },
  ])
  await superDb.update(probe).set({ secret: null }).where(eq(probe.id, 2))
  expect((await read()).rows).toEqual([{ secret: null }])
  expect(await superDb.select({ secret: probe.secret }).from(probe).where(eq(probe.id, 2))).toEqual([{ secret: null }])
})

test('a failed query on an encrypted column does not repeat the clear text', async () => {
  await superDb.insert(probe).values({ id: 5, secret: 'first' })
  const failure = await superDb
    .insert(probe)
    .values({ id: 5, secret: 'clear-text-of-the-second' })
    .then(
      () => undefined,
      (error: Error) => error,
    )
  expect(failure).toMatchObject({ cause: { code: '23505' } })
  expect(`${failure?.message} ${failure?.cause}`).not.toContain('clear-text-of-the-second')
})

test('an equality filter on an encrypted column finds nothing', async () => {
  await superDb.insert(probe).values({ id: 3, secret: 'findable' })
  expect(await superDb.select().from(probe).where(eq(probe.secret, 'findable'))).toEqual([])
})

test('an encrypted column refuses a value that was stored in another column', async () => {
  const elsewhere = encryptSecret(deriveKey(masterKey, 'probe'), 'from another column', 'probe.other')
  await superDb.execute(sql`insert into encrypted_text_probe (id, secret) values (4, ${elsewhere})`)
  await expect(superDb.select().from(probe).where(eq(probe.id, 4))).rejects.toThrow('cannot be decrypted')
})
