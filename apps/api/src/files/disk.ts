import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import { type FileHandle, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { canonicalUuid } from '../db/uuid.ts'
import { errorCode } from '../error-code.ts'
import { FileMissing, type FileStore, StorageFull, splitObjectKey } from './store.ts'

const PARTIAL = '.partial'

/**
 * Keeps files in a folder of this machine, as `<folder>/<company id>/<first two characters>/<uuid>`.
 *
 * A file is written as `<folder>/<company id>.<uuid>.partial`, then renamed to its place. The partial file lies in the
 * folder itself, so that a write that fails leaves nothing behind, not even an empty folder.
 *
 * The folder must exist: see `makeFilesFolder`. It is never made here: if a volume is not mounted, files must not go
 * somewhere else.
 */
export function createDiskStore(folder: string): FileStore {
  const root = resolve(folder)

  const placesOf = (objectKey: string) => {
    const { companyId, fileId } = splitObjectKey(objectKey)
    const company = join(root, companyId)
    const parent = join(company, fileId.slice(0, 2))
    return { company, parent, final: join(parent, fileId), partial: join(root, `${companyId}.${fileId}${PARTIAL}`) }
  }

  const store = async (objectKey: string, body: Readable) => {
    const { company, parent, final, partial } = placesOf(objectKey)
    // One writer at a time holds a key, because the second cannot make the partial file. So what a writer sees at the
    // final place does not change until it renames, which would replace a file without a word.
    const file = await create(partial)
    try {
      try {
        if (await statIfThere(final)) throw alreadyInUse()
        await file.writeFile(body)
        await file.sync()
      } finally {
        await file.close()
      }
      await mkdir(parent, { recursive: true, mode: 0o700 })
      try {
        await rename(partial, final)
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error
        throw new FileMissing(`The file ${objectKey} was removed while it was written`, { cause: error })
      }
    } catch (error) {
      await rm(partial, { force: true })
      throw error
    }
    // A power failure loses the name of the file unless the folders that lead to it reach the disk too.
    for (const each of [parent, company, root]) await syncFolder(each)
  }

  return {
    async put(objectKey, body) {
      // The body may break before anything reads it, and an error that nobody listens to ends the process. The error
      // is not lost: reading a broken stream throws it.
      body.on('error', () => {})
      try {
        await store(objectKey, body)
      } catch (error) {
        body.destroy()
        throw hasCode(error, 'ENOSPC') ? storageFull(root, error) : error
      }
    },

    async get(objectKey) {
      const { final } = placesOf(objectKey)
      try {
        const file = await open(final, 'r')
        return file.createReadStream()
      } catch (error) {
        if (hasCode(error, 'ENOENT')) throw new FileMissing(`There is no file ${objectKey}`, { cause: error })
        throw error
      }
    },

    async remove(objectKey) {
      const { final, partial } = placesOf(objectKey)
      // In this order: a file that gets its name between the two is then found under it.
      await rm(partial, { force: true })
      await rm(final, { force: true })
    },

    async *list(companyId) {
      const company = canonicalUuid(companyId, 'The company id')
      const listed = new Set<string>()
      for await (const { fileId, path, isPartial } of filesOf(root, company)) {
        // It was given as a partial file, and got its name since.
        if (listed.has(fileId)) continue
        const found = await statIfThere(path)
        // A file may be removed, or renamed to its final place, while the list is read.
        if (!found) continue
        if (isPartial) listed.add(fileId)
        yield { objectKey: `${company}/${fileId}`, storedAt: found.mtime, size: found.size }
      }
    },

    async check() {
      const probe = join(root, `.probe-${randomUUID()}`)
      try {
        const file = await create(probe)
        try {
          await file.writeFile('probe')
          await file.sync()
        } finally {
          await file.close()
          await rm(probe)
        }
      } catch (error) {
        if (hasCode(error, 'ENOSPC')) throw storageFull(root, error)
        throw new Error(`Files cannot be stored in the folder ${root}`, { cause: error })
      }
    },
  }
}

/**
 * Makes the folder of `createDiskStore` when the server starts for the first time, or throws and names it. The folder
 * above it must exist: a path that leads nowhere is a mistake, or a volume that is not mounted. Only with `withParents`
 * are the folders above it made too: that is for a path that no operator chose.
 */
export async function makeFilesFolder(folder: string, { withParents = false } = {}): Promise<void> {
  const path = resolve(folder)
  try {
    await mkdir(path, { mode: 0o700, recursive: withParents })
  } catch (error) {
    const isFolder = await stat(path).then(
      (found) => found.isDirectory(),
      () => false,
    )
    if (!isFolder) throw new Error(`FILES_DIR cannot be used: ${path} (${errorCode(error)})`, { cause: error })
  }
}

const FILE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The files of a company, the partial ones first: one that is renamed in the meantime is then found at its place. */
async function* filesOf(
  root: string,
  company: string,
): AsyncGenerator<{ fileId: string; path: string; isPartial: boolean }> {
  for (const name of await readdir(root)) {
    if (!name.startsWith(`${company}.`) || !name.endsWith(PARTIAL)) continue
    const fileId = name.slice(company.length + 1, -PARTIAL.length)
    if (FILE_ID.test(fileId)) yield { fileId, path: join(root, name), isPartial: true }
  }
  for (const start of await namesIn(join(root, company))) {
    if (!/^[0-9a-f]{2}$/.test(start)) continue
    for (const name of await namesIn(join(root, company, start))) {
      if (!FILE_ID.test(name) || !name.startsWith(start)) continue
      yield { fileId: name, path: join(root, company, start, name), isPartial: false }
    }
  }
}

/** The names in a folder, none if it does not exist. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return []
    throw error
  }
}

/** Opens a new file that only the server's user can read. */
async function create(path: string): Promise<FileHandle> {
  try {
    return await open(path, 'wx', 0o600)
  } catch (error) {
    throw hasCode(error, 'EEXIST') ? alreadyInUse(error) : error
  }
}

/** What the disk says of a file, or nothing if it does not exist. */
async function statIfThere(path: string): Promise<Stats | undefined> {
  try {
    return await stat(path)
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

/** Makes the names in a folder survive a power failure. */
export async function syncFolder(path: string): Promise<void> {
  const folder = await open(path, 'r')
  try {
    await folder.sync()
  } finally {
    await folder.close()
  }
}

function alreadyInUse(cause?: unknown): Error {
  return new Error('This object key is already in use', { cause })
}

function storageFull(root: string, cause: unknown): StorageFull {
  return new StorageFull(`There is no room left in the folder ${root}`, { cause })
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}
