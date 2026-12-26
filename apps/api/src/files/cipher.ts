import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { Transform } from 'node:stream'

// The format of every stored file. It must never change under the name RBF1, or what is stored can no longer be read.
//
// - The four letters `RBF1`, then 16 random bytes of salt.
// - The content in chunks of 65,536 bytes, the last one shorter or equal, each under AES-256-GCM and followed by
//   its 16-byte tag. An empty file has one empty chunk.
// - The key of a file is HKDF-SHA256 of the company's key, with the salt and the label `file:<name>`. The name is
//   the object key, so a file moved to another key or another company does not open.
// - The nonce of a chunk is its number on 11 bytes, big endian, then one byte: 1 for the last chunk, else 0. Chunks
//   that were swapped or repeated do not open, nor does a file whose end was cut off. A nonce is used once: each
//   file has its own key.

const MAGIC = Buffer.from('RBF1', 'latin1')
const SALT_BYTES = 16
const HEADER_BYTES = MAGIC.length + SALT_BYTES
const CHUNK_BYTES = 65_536
const KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16
const ALGORITHM = 'aes-256-gcm'

type Give = (bytes: Buffer) => void
/** Takes bytes in pieces of any size, and is told when there are no more. */
type Sink = { add(bytes: Buffer): void; end(): void }

/** Encrypts what passes through it, for storage under `objectKey`. `key` is the key of the company. */
export function encryptStream(key: Buffer, objectKey: string): Transform {
  return toTransform((give) => sealer(key, objectKey, give))
}

/**
 * Decrypts a file that `encryptStream` made with the same key and object key. A chunk comes out only once its tag is
 * verified. What comes out is the whole file only if the stream ends without an error: a file whose end was cut off
 * gives its good chunks, then the error.
 */
export function decryptStream(key: Buffer, objectKey: string): Transform {
  return toTransform((give) => opener(key, objectKey, give))
}

/** Encrypts bytes held in memory, in the same format, with `context` in place of the object key. */
export function sealBytes(key: Buffer, bytes: Uint8Array, context: string): Buffer {
  return collect(bytes, (give) => sealer(key, context, give))
}

/** Decrypts what `sealBytes` returned for the same key and context. Throws, and returns nothing, if it was altered. */
export function openBytes(key: Buffer, sealed: Buffer, context: string): Buffer {
  return collect(sealed, (give) => opener(key, context, give))
}

function sealer(key: Buffer, name: string, give: Give): Sink {
  requireKey(key)
  const salt = randomBytes(SALT_BYTES)
  const ownKey = fileKey(key, salt, name)
  give(Buffer.concat([MAGIC, salt]))
  return inChunks(CHUNK_BYTES, (chunk, nonce) => {
    const cipher = createCipheriv(ALGORITHM, ownKey, nonce, { authTagLength: TAG_BYTES })
    give(Buffer.concat([cipher.update(chunk), cipher.final(), cipher.getAuthTag()]))
  })
}

function opener(key: Buffer, name: string, give: Give): Sink {
  requireKey(key)
  let header = Buffer.alloc(0)
  let chunks: Sink | undefined
  return {
    add(bytes) {
      if (chunks) return chunks.add(bytes)
      header = Buffer.concat([header, bytes])
      if (header.length < HEADER_BYTES) return
      if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw cannotOpen()
      const ownKey = fileKey(key, header.subarray(MAGIC.length, HEADER_BYTES), name)
      chunks = inChunks(CHUNK_BYTES + TAG_BYTES, (chunk, nonce) => give(openChunk(ownKey, chunk, nonce)))
      chunks.add(header.subarray(HEADER_BYTES))
    },
    end() {
      if (!chunks) throw cannotOpen()
      chunks.end()
    },
  }
}

function openChunk(ownKey: Buffer, chunk: Buffer, nonce: Buffer): Buffer {
  if (chunk.length < TAG_BYTES) throw cannotOpen()
  const tagStart = chunk.length - TAG_BYTES
  const decipher = createDecipheriv(ALGORITHM, ownKey, nonce, { authTagLength: TAG_BYTES })
  decipher.setAuthTag(chunk.subarray(tagStart))
  try {
    return Buffer.concat([decipher.update(chunk.subarray(0, tagStart)), decipher.final()])
  } catch {
    // The cipher says the same for altered bytes, another key and another place in the file.
    throw cannotOpen()
  }
}

/**
 * Cuts what it is given into chunks of `size` bytes and calls `handle` with each one and its nonce. The last chunk
 * has 0 to `size` bytes. The memory of a chunk is used again for the next one.
 */
function inChunks(size: number, handle: (chunk: Buffer, nonce: Buffer) => void): Sink {
  const held = Buffer.alloc(size)
  let length = 0
  let number = 0
  const release = (last: boolean) => {
    const nonce = Buffer.alloc(NONCE_BYTES)
    // The 6 low bytes of the 11 are the most that Node.js writes at once, and enough for 2^64 bytes of content.
    nonce.writeUIntBE(number, NONCE_BYTES - 1 - 6, 6)
    nonce.writeUInt8(last ? 1 : 0, NONCE_BYTES - 1)
    handle(held.subarray(0, length), nonce)
    number++
    length = 0
  }
  return {
    add(bytes) {
      let rest = bytes
      while (rest.length > 0) {
        // A full chunk waits for the next byte: until then it may be the last one.
        if (length === size) release(false)
        const copied = rest.copy(held, length)
        length += copied
        rest = rest.subarray(copied)
      }
    },
    end: () => release(true),
  }
}

function fileKey(key: Buffer, salt: Buffer, name: string): Buffer {
  return Buffer.from(hkdfSync('sha256', key, salt, `file:${name}`, KEY_BYTES))
}

/** HKDF takes a key of any length, even an empty one, so a mistake would not show. */
function requireKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) throw new Error(`The key of a company must have ${KEY_BYTES} bytes`)
}

function cannotOpen(): Error {
  return new Error('The stored file cannot be opened')
}

function toTransform(makeSink: (give: Give) => Sink): Transform {
  const attempt = (step: () => void, done: (error?: Error) => void) => {
    try {
      step()
    } catch (error) {
      return done(error instanceof Error ? error : new Error('The file cipher failed', { cause: error }))
    }
    done()
  }
  const transform = new Transform({
    transform: (bytes: Buffer, _encoding, done) => attempt(() => sink.add(bytes), done),
    flush: (done) => attempt(() => sink.end(), done),
  })
  const sink = makeSink((bytes) => transform.push(bytes))
  return transform
}

function collect(bytes: Uint8Array, makeSink: (give: Give) => Sink): Buffer {
  const given: Buffer[] = []
  const sink = makeSink((part) => given.push(part))
  sink.add(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  sink.end()
  return Buffer.concat(given)
}
