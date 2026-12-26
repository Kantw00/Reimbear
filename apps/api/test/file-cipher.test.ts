import { createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { Readable, type Transform } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { expect, test } from 'vitest'
import { decryptStream, encryptStream, openBytes, sealBytes } from '../src/files/cipher.ts'

const HEADER = 4 + 16
const CHUNK = 65_536
const SEALED_CHUNK = CHUNK + 16

const companyKey = randomBytes(32)
const objectKey = '0193b3a0-7c1e-7000-8000-00000000000a/5a0c1d52-3f0e-4c55-9d3b-0d6f6f1a2b3c'

/** Cuts the bytes into pieces, as a network connection does. */
function pieces(bytes: Buffer, size: number): Buffer[] {
  const cut: Buffer[] = []
  for (let start = 0; start < bytes.length; start += size) cut.push(bytes.subarray(start, start + size))
  return cut
}

function through(bytes: Buffer, transform: Transform, size = 10_000): Promise<Buffer> {
  return pipeline(Readable.from(pieces(bytes, size)), transform, buffer)
}

/** Decrypts a file that must be refused, and returns what was given out before the refusal. */
async function givenOutBeforeRefusal(sealed: Buffer, key = companyKey, name = objectKey): Promise<Buffer> {
  const given: Buffer[] = []
  const reading = pipeline(Readable.from(pieces(sealed, 10_000)), decryptStream(key, name), async (source) => {
    for await (const bytes of source) given.push(bytes)
  })
  await expect(reading).rejects.toThrow('The stored file cannot be opened')
  return Buffer.concat(given)
}

function withChangedByte(sealed: Buffer, position: number): Buffer {
  const changed = Buffer.from(sealed)
  changed[position] = (changed[position] ?? 0) ^ 1
  return changed
}

test.each([0, 1, 65_535, 65_536, 65_537, 131_072, 1_000_000])(
  'a file of %i bytes comes back the same',
  async (size) => {
    const content = randomBytes(size)
    const sealed = await through(content, encryptStream(companyKey, objectKey))
    expect(sealed).toHaveLength(HEADER + size + 16 * Math.max(1, Math.ceil(size / CHUNK)))
    expect((await through(sealed, decryptStream(companyKey, objectKey))).equals(content)).toBe(true)

    const bytes = sealBytes(companyKey, content, 'look')
    expect(bytes).toHaveLength(sealed.length)
    expect(openBytes(companyKey, bytes, 'look').equals(content)).toBe(true)
  },
)

test.each([1, 19, 21, 200_000])('the size of the pieces, here %i bytes, changes nothing', async (size) => {
  const content = randomBytes(70_000)
  const sealed = await through(content, encryptStream(companyKey, objectKey), size)
  expect((await through(sealed, decryptStream(companyKey, objectKey), size)).equals(content)).toBe(true)
})

test('a stored file can be read from the description of the format alone', async () => {
  const content = randomBytes(CHUNK + 1)
  const sealed = await through(content, encryptStream(companyKey, objectKey))
  expect(sealed.subarray(0, 4).toString('latin1')).toBe('RBF1')

  const key = Buffer.from(hkdfSync('sha256', companyKey, sealed.subarray(4, HEADER), `file:${objectKey}`, 32))
  const open = (chunk: Buffer, nonce: string) => {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'hex'), { authTagLength: 16 })
    decipher.setAuthTag(chunk.subarray(-16))
    return Buffer.concat([decipher.update(chunk.subarray(0, -16)), decipher.final()])
  }
  // The number of the chunk on 11 bytes, then 1 for the last chunk.
  const first = open(sealed.subarray(HEADER, HEADER + SEALED_CHUNK), '000000000000000000000000')
  const last = open(sealed.subarray(HEADER + SEALED_CHUNK), '000000000000000000000101')
  expect(first).toHaveLength(CHUNK)
  expect(Buffer.concat([first, last]).equals(content)).toBe(true)
})

test('bytes sealed at once and a stream have the same format', async () => {
  const content = randomBytes(70_000)
  const sealed = await through(content, encryptStream(companyKey, objectKey))
  expect(openBytes(companyKey, sealed, objectKey).equals(content)).toBe(true)
})

test('the same file twice gives different bytes', async () => {
  const content = Buffer.from('the same receipt')
  const [a, b] = [
    await through(content, encryptStream(companyKey, objectKey)),
    await through(content, encryptStream(companyKey, objectKey)),
  ]
  expect(a.subarray(4, HEADER).equals(b.subarray(4, HEADER))).toBe(false)
  expect(a.subarray(HEADER).equals(b.subarray(HEADER))).toBe(false)
  expect(sealBytes(companyKey, content, 'look').equals(sealBytes(companyKey, content, 'look'))).toBe(false)
})

// Three chunks: two full ones and a short one.
const content = randomBytes(2 * CHUNK + 1000)
const sealed = sealBytes(companyKey, content, objectKey)
const [first, second, last] = [
  sealed.subarray(HEADER, HEADER + SEALED_CHUNK),
  sealed.subarray(HEADER + SEALED_CHUNK, HEADER + 2 * SEALED_CHUNK),
  sealed.subarray(HEADER + 2 * SEALED_CHUNK),
]
const header = sealed.subarray(0, HEADER)

// How many whole chunks a reader may have given out before it meets what is wrong.
const altered: [what: string, bytes: Buffer, goodChunks: number][] = [
  ['a changed byte in the name of the format', withChangedByte(sealed, 0), 0],
  ['a changed byte in the salt', withChangedByte(sealed, 4), 0],
  ['a changed byte in the first chunk', withChangedByte(sealed, HEADER), 0],
  ['a changed byte in the second chunk', withChangedByte(sealed, HEADER + SEALED_CHUNK + 5), 1],
  ['a changed byte in the tag of the second chunk', withChangedByte(sealed, HEADER + 2 * SEALED_CHUNK - 1), 1],
  ['a changed byte in the last chunk', withChangedByte(sealed, HEADER + 2 * SEALED_CHUNK), 2],
  ['a removed last chunk', Buffer.concat([header, first, second]), 1],
  ['a removed first chunk', Buffer.concat([header, second, last]), 0],
  ['two swapped chunks', Buffer.concat([header, second, first, last]), 0],
  ['a repeated chunk', Buffer.concat([header, first, first, last]), 1],
  ['a last chunk cut short', sealed.subarray(0, -1), 2],
  ['a last chunk shorter than its tag', sealed.subarray(0, HEADER + 2 * SEALED_CHUNK + 15), 2],
  ['a byte added at the end', Buffer.concat([sealed, Buffer.from([0])]), 2],
  ['a second file added at the end', Buffer.concat([sealed, sealed]), 2],
  ['a header without a chunk', header, 0],
  ['a header cut short', sealed.subarray(0, HEADER - 1), 0],
  ['an empty file', Buffer.alloc(0), 0],
]

test.each(altered)('%s is refused, and no byte of a bad chunk is given out', async (_what, bytes, goodChunks) => {
  const given = await givenOutBeforeRefusal(bytes)
  expect(given.length).toBeLessThanOrEqual(goodChunks * CHUNK)
  expect(given.equals(content.subarray(0, given.length))).toBe(true)
  expect(() => openBytes(companyKey, bytes, objectKey)).toThrow('The stored file cannot be opened')
})

test('a file moved to another object key or company key is refused', async () => {
  const elsewhere = objectKey.replace('0000000a', '0000000b')
  expect(await givenOutBeforeRefusal(sealed, companyKey, elsewhere)).toHaveLength(0)
  expect(await givenOutBeforeRefusal(sealed, randomBytes(32))).toHaveLength(0)
  expect(() => openBytes(companyKey, sealed, elsewhere)).toThrow('The stored file cannot be opened')
  expect(() => openBytes(randomBytes(32), sealed, objectKey)).toThrow('The stored file cannot be opened')
})

test('a key that does not have 32 bytes is refused before anything is read or written', () => {
  for (const key of [Buffer.alloc(0), randomBytes(31)]) {
    expect(() => encryptStream(key, objectKey)).toThrow('must have 32 bytes')
    expect(() => decryptStream(key, objectKey)).toThrow('must have 32 bytes')
    expect(() => sealBytes(key, content, 'look')).toThrow('must have 32 bytes')
    expect(() => openBytes(key, sealed, objectKey)).toThrow('must have 32 bytes')
  }
})
