import { createHash } from 'node:crypto'
import { pipeline, type Readable, Transform } from 'node:stream'
import { ZipFile } from 'yazl'
import { decryptStream } from '../files/cipher.ts'
import type { FileStore } from '../files/store.ts'

/** A stored receipt, and what it was when it was received. */
export type ArchivedReceipt = {
  /** Its name in the archive. */
  name: string
  objectKey: string
  byteSize: number
  sha256: Buffer
  receivedAt: Date
}

/** A file that is made for the archive. */
export type ArchivedDocument = { name: string; content: Buffer }

/**
 * The receipts as a ZIP, read from the store one by one while the archive is sent. They are not compressed: images and
 * PDF files hardly get smaller.
 *
 * Each is checked as it is read. One that is missing or altered ends the archive with an error before its directory is
 * written, so that no program opens it as if it were whole. The documents come before the receipts.
 */
export function receiptArchive(
  files: FileStore,
  key: Buffer,
  receipts: readonly ArchivedReceipt[],
  documents: readonly ArchivedDocument[] = [],
): Readable {
  const zip = new ZipFile()
  const archive = zip.outputStream
  let current: Readable | undefined
  const fail = (error: Error) => archive.destroy(error)
  zip.on('error', fail)
  // Whoever downloads can leave: the file that is being read is then closed.
  archive.on('close', () => current?.destroy())

  for (const { name, content } of documents) zip.addBuffer(content, name, { compress: false })
  for (const receipt of receipts) {
    const { name, byteSize, receivedAt } = receipt
    zip.addReadStreamLazy(name, { size: byteSize, mtime: receivedAt, compress: false }, (done) => {
      openReceipt(files, key, receipt, fail).then(
        (content) => {
          current = content
          if (archive.destroyed) content.destroy()
          else done(null, content)
        },
        (error: Error) => done(error),
      )
    })
  }
  zip.end()
  return archive
}

async function openReceipt(
  files: FileStore,
  key: Buffer,
  { objectKey, byteSize, sha256 }: ArchivedReceipt,
  fail: (error: Error) => void,
): Promise<Readable> {
  const stored = await files.get(objectKey)
  return pipeline(stored, decryptStream(key, objectKey), verified(byteSize, sha256), (error) => {
    if (error) fail(error)
  })
}

/** Passes a file on, and fails at its end unless it is the one that was received. */
function verified(byteSize: number, sha256: Buffer): Transform {
  const hash = createHash('sha256')
  let length = 0
  return new Transform({
    transform(bytes: Buffer, _encoding, done) {
      hash.update(bytes)
      length += bytes.length
      done(null, bytes)
    },
    flush(done) {
      const isSame = length === byteSize && hash.digest().equals(sha256)
      done(isSame ? null : new Error('A stored receipt is not the one that was received'))
    },
  })
}
