import { randomUUID } from 'node:crypto'
import type { Readable } from 'node:stream'
import { canonicalUuid } from '../db/uuid.ts'

/**
 * Keeps files under object keys. It knows nothing of what they hold: the caller encrypts a file before `put` and
 * decrypts it after `get`, see `cipher.ts`. Every method refuses an object key that `newObjectKey` cannot have made.
 */
export type FileStore = {
  /**
   * Stores a file, which survives a power failure once this returns. Until then `get` does not find it. Throws if
   * the key is already in use, if `body` breaks, `StorageFull` if there is no room, and `FileMissing` if the file is
   * removed while it is written; `body` is then destroyed.
   */
  put(objectKey: string, body: Readable): Promise<void>
  /** Opens a file. Throws `FileMissing` if there is none under this key. */
  get(objectKey: string): Promise<Readable>
  /**
   * Removes a file, one that is being written, and what a crash left of one. Does nothing if there is none, so it can
   * be done again.
   */
  remove(objectKey: string): Promise<void>
  /**
   * Lists what is stored for a company, in no order, each file once, with the bytes that it takes. It includes a file
   * that is being written, and one that a crash left half written, so that the latter is found and removed like any file
   * that nobody owns.
   */
  list(companyId: string): AsyncIterable<{ objectKey: string; storedAt: Date; size: number }>
  /** Writes and removes a small file. Throws, naming the place, if files cannot be stored there. */
  check(): Promise<void>
}

export class FileMissing extends Error {
  override name = 'FileMissing'
}

export class StorageFull extends Error {
  override name = 'StorageFull'
}

const OBJECT_KEY = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

/** Returns a key for a new file of a company, `<company id>/<random uuid>`. */
export function newObjectKey(companyId: string): string {
  return `${canonicalUuid(companyId, 'The company id')}/${randomUUID()}`
}

/**
 * Splits an object key into its two ids. A store calls it before it makes a path or an address from the key, so that
 * no key leads out of the store. Capital letters are refused, because some disks do not tell them apart.
 */
export function splitObjectKey(objectKey: string): { companyId: string; fileId: string } {
  const [, companyId, fileId] = OBJECT_KEY.exec(objectKey) ?? []
  if (companyId === undefined || fileId === undefined) {
    throw new Error('An object key must be two UUIDs with a slash between them')
  }
  return { companyId, fileId }
}
