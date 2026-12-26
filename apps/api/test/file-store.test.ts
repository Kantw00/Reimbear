import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { type FileHandle, open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { decryptStream, encryptStream } from '../src/files/cipher.ts'
import { createDiskStore } from '../src/files/disk.ts'
import { FileMissing, type FileStore, newObjectKey, StorageFull } from '../src/files/store.ts'

const A = '0193b3a0-7c1e-7000-8000-00000000000a'
const B = '0193b3a0-7c1e-7000-8000-00000000000b'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

let folder: string
let store: FileStore

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'reimbear-files-'))
  store = createDiskStore(folder)
})

afterEach(() => {
  vi.restoreAllMocks()
  chmodSync(folder, 0o700)
  rmSync(folder, { recursive: true, force: true })
})

/** Where the store keeps a file. */
function pathOf(objectKey: string): string {
  const [company = '', file = ''] = objectKey.split('/')
  return join(folder, company, file.slice(0, 2), file)
}

function filesOnDisk(): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

async function listed(companyId: string): Promise<string[]> {
  const keys: string[] = []
  for await (const { objectKey } of store.list(companyId)) keys.push(objectKey)
  return keys.sort()
}

/** Gives some bytes, then breaks. */
async function* breaking(): AsyncGenerator<Buffer> {
  yield randomBytes(100_000)
  throw new Error('the connection was lost')
}

/** What the methods of an open file are found on, so that a test can put another one in their place. */
async function fileMethods(): Promise<FileHandle> {
  const file = await open(import.meta.filename)
  await file.close()
  return Object.getPrototypeOf(file) as FileHandle
}

/** Makes the next write to any open file fail with this code, after some bytes reached the disk. */
async function failNextWrite(code: string): Promise<void> {
  vi.spyOn(await fileMethods(), 'writeFile').mockImplementationOnce(async function (this: FileHandle) {
    await this.write(Buffer.from('the first bytes'))
    throw Object.assign(new Error('write failed'), { code })
  })
}

test('an object key is the company and a random UUID', () => {
  const [company, file, ...rest] = newObjectKey(A.toUpperCase()).split('/')
  expect(company).toBe(A)
  expect(file).toMatch(UUID)
  expect(rest).toEqual([])
  expect(newObjectKey(A)).not.toBe(newObjectKey(A))
  expect(() => newObjectKey('../secrets')).toThrow('The company id must be a UUID')
})

test('a stored file comes back the same', async () => {
  const [key, content] = [newObjectKey(A), randomBytes(200_000)]
  await store.put(key, Readable.from([content.subarray(0, 70_000), content.subarray(70_000)]))
  expect((await buffer(await store.get(key))).equals(content)).toBe(true)
})

test('a file lies under its company and its first two characters, for the server alone', async () => {
  const key = newObjectKey(A)
  await store.put(key, Readable.from([Buffer.from('content')]))
  expect(filesOnDisk()).toEqual([pathOf(key)])
  expect(statSync(pathOf(key)).mode & 0o777).toBe(0o600)
  expect(statSync(join(folder, A)).mode & 0o777).toBe(0o700)
})

test('the disk does not hold the content of an encrypted file', async () => {
  const [key, companyKey] = [newObjectKey(A), randomBytes(32)]
  const content = Buffer.from('Hotel Bellevue, room 12, CHF 180.00\n'.repeat(5000))
  await store.put(key, Readable.from([content]).pipe(encryptStream(companyKey, key)))
  expect(readFileSync(pathOf(key)).includes('Bellevue')).toBe(false)
  const opened = await buffer((await store.get(key)).pipe(decryptStream(companyKey, key)))
  expect(opened.equals(content)).toBe(true)
})

test('an existing key is refused, and its file stays as it was', async () => {
  const key = newObjectKey(A)
  await store.put(key, Readable.from([Buffer.from('first')]))
  const body = Readable.from([Buffer.from('second')])
  await expect(store.put(key, body)).rejects.toThrow('already in use')
  expect(body.destroyed).toBe(true)
  expect((await buffer(await store.get(key))).toString()).toBe('first')
  expect(filesOnDisk()).toEqual([pathOf(key)])
})

test('of two writes to one key at the same moment, one is stored and the other refused', async () => {
  const key = newObjectKey(A)
  const contents = [randomBytes(300_000), randomBytes(300_000)]
  const results = await Promise.allSettled(contents.map((content) => store.put(key, Readable.from([content]))))
  expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  const winner = contents[results.findIndex((result) => result.status === 'fulfilled')]
  expect((await buffer(await store.get(key))).equals(winner ?? Buffer.alloc(0))).toBe(true)
  expect(filesOnDisk()).toEqual([pathOf(key)])
})

test('a source that breaks leaves the folder empty', async () => {
  await expect(store.put(newObjectKey(A), Readable.from(breaking()))).rejects.toThrow('the connection was lost')
  expect(readdirSync(folder)).toEqual([])
})

test('a source that broke, or was closed, before it was read leaves the folder empty', async () => {
  const [broken, closed] = [new PassThrough(), new PassThrough()]
  const refused = expect(store.put(newObjectKey(A), broken)).rejects.toThrow('the connection was lost')
  broken.destroy(new Error('the connection was lost'))
  await refused
  closed.write('the first bytes')
  closed.destroy()
  await expect(store.put(newObjectKey(A), closed)).rejects.toMatchObject({ code: 'ERR_STREAM_PREMATURE_CLOSE' })
  expect(readdirSync(folder)).toEqual([])
})

test('a file is not there under its key before it is whole', async () => {
  const [key, body] = [newObjectKey(A), new PassThrough()]
  const storing = store.put(key, body)
  body.write('the first half')
  await vi.waitFor(() => expect(filesOnDisk().map((path) => statSync(path).size)).toEqual([14]))
  expect(filesOnDisk()[0]).toMatch(/\.partial$/)
  await expect(store.get(key)).rejects.toThrow(FileMissing)
  body.end(' and the second')
  await storing
  expect((await buffer(await store.get(key))).toString()).toBe('the first half and the second')
  expect(filesOnDisk()).toEqual([pathOf(key)])
})

test('a full disk is told apart from other failures, and leaves the folder empty', async () => {
  await failNextWrite('ENOSPC')
  await expect(store.put(newObjectKey(A), Readable.from([Buffer.from('content')]))).rejects.toThrow(StorageFull)
  expect(readdirSync(folder)).toEqual([])
  await failNextWrite('EIO')
  await expect(store.put(newObjectKey(A), Readable.from([Buffer.from('content')]))).rejects.toMatchObject({
    code: 'EIO',
  })
  expect(readdirSync(folder)).toEqual([])
})

test('a file reaches the disk whole before it gets its name, and its folders after', async () => {
  const key = newObjectKey(A)
  const synced: { named: boolean; sizes: number[] }[] = []
  vi.spyOn(await fileMethods(), 'sync').mockImplementation(async () => {
    synced.push({ named: existsSync(pathOf(key)), sizes: filesOnDisk().map((path) => statSync(path).size) })
  })
  await store.put(key, Readable.from([randomBytes(100_000)]))
  expect(synced[0]).toEqual({ named: false, sizes: [100_000] })
  // The folder of the file, that of the company and the root.
  expect(synced.slice(1)).toEqual(Array.from({ length: 3 }, () => ({ named: true, sizes: [100_000] })))
})

test('a file that did not reach the disk gets no name', async () => {
  const key = newObjectKey(A)
  vi.spyOn(await fileMethods(), 'sync').mockRejectedValueOnce(Object.assign(new Error('sync failed'), { code: 'EIO' }))
  await expect(store.put(key, Readable.from([Buffer.from('content')]))).rejects.toMatchObject({ code: 'EIO' })
  expect(readdirSync(folder)).toEqual([])
})

test('a file removed while it is written is not stored, and the writer is told', async () => {
  const [key, body] = [newObjectKey(A), new PassThrough()]
  const storing = store.put(key, body)
  body.write('the first half')
  await vi.waitFor(() => expect(filesOnDisk()).toHaveLength(1))
  await store.remove(key)
  body.end(' and the second')
  await expect(storing).rejects.toThrow(FileMissing)
  expect(filesOnDisk()).toEqual([])
})

test('a file removed at the moment it gets its name is gone', async () => {
  for (let round = 0; round < 200; round++) {
    const [key, body] = [newObjectKey(A), new PassThrough()]
    const storing = store.put(key, body).catch(() => {})
    await vi.waitFor(() => expect(filesOnDisk()).toHaveLength(1), { interval: 1 })
    body.end('content')
    await sleep(round % 4)
    await store.remove(key)
    await storing
    expect(filesOnDisk()).toEqual([])
  }
})

test('two lists at once each give a file once, although it gets its name meanwhile', async () => {
  const [stored, key, body] = [newObjectKey(A), newObjectKey(A), new PassThrough()]
  await store.put(stored, Readable.from([Buffer.from('content')]))
  const storing = store.put(key, body)
  body.write('the first half')
  await vi.waitFor(() => expect(filesOnDisk()).toHaveLength(2))
  const lists = [store.list(A), store.list(A)].map((list) => list[Symbol.asyncIterator]())
  const first = await Promise.all(lists.map((list) => list.next()))
  expect(first.map(({ value }) => value.objectKey)).toEqual([key, key])
  body.end()
  await storing
  for (const list of lists) {
    const others: string[] = []
    for (let next = await list.next(); !next.done; next = await list.next()) others.push(next.value.objectKey)
    expect(others).toEqual([stored])
  }
  expect(await listed(A)).toEqual([stored, key].sort())
})

const file = '5a0c1d52-3f0e-4c55-9d3b-0d6f6f1a2b3c'
test.each([
  ['an empty key', ''],
  ['a parent folder', '../'],
  ['a path out of the store', `../${A}/${file}`],
  ['a parent folder in place of the file', `${A}/..`],
  ['an absolute path', '/etc/passwd'],
  ['an absolute path that ends with a key', `/${A}/${file}`],
  ['a company alone', A],
  ['a third part', `${A}/${file}/${file}`],
  ['a line break at the end', `${A}/${file}\n`],
  ['capital letters', `${A}/${file.toUpperCase()}`],
])('%s is refused as an object key', async (_what, key) => {
  const refusal = 'An object key must be two UUIDs with a slash between them'
  await expect(store.put(key, Readable.from([Buffer.from('content')]))).rejects.toThrow(refusal)
  await expect(store.get(key)).rejects.toThrow(refusal)
  await expect(store.remove(key)).rejects.toThrow(refusal)
  expect(readdirSync(folder)).toEqual([])
})

test('a file that is not there is missing, and removing it again changes nothing', async () => {
  const [key, other] = [newObjectKey(A), newObjectKey(A)]
  await expect(store.get(key)).rejects.toThrow(FileMissing)
  await store.put(key, Readable.from([Buffer.from('content')]))
  await store.put(other, Readable.from([Buffer.from('other')]))
  await store.remove(key)
  await store.remove(key)
  await expect(store.get(key)).rejects.toThrow(FileMissing)
  expect(filesOnDisk()).toEqual([pathOf(other)])
})

test('the list holds the files of one company, with the time they were stored', async () => {
  const keys = [newObjectKey(A), newObjectKey(A), newObjectKey(A)].sort()
  for (const key of [...keys, newObjectKey(B)]) await store.put(key, Readable.from([Buffer.from('content')]))
  writeFileSync(join(folder, A, 'notes.txt'), 'not a stored file')
  mkdirSync(join(folder, A, '00'), { recursive: true })
  writeFileSync(join(folder, A, '00', '.DS_Store'), 'not a stored file')
  expect(await listed(A)).toEqual(keys)
  expect(await listed(A.toUpperCase())).toEqual(keys)
  expect(await listed(randomUUID())).toEqual([])
  await expect(listed('..')).rejects.toThrow('The company id must be a UUID')

  const stored = new Date('2026-03-01T10:00:00Z')
  for (const key of keys) utimesSync(pathOf(key), stored, stored)
  for await (const { storedAt, size } of store.list(A)) expect([storedAt, size]).toEqual([stored, 'content'.length])
})

test('what a crash left half written is listed under its key and can be removed', async () => {
  const [key, body] = [newObjectKey(A), new PassThrough()]
  const storing = store.put(key, body)
  body.write('the first half')
  await vi.waitFor(() => expect(filesOnDisk()).toHaveLength(1))
  const [partial = ''] = filesOnDisk()
  body.destroy()
  await expect(storing).rejects.toThrow()
  // The process that crashed did not clean up.
  writeFileSync(partial, 'the first half')

  expect(await listed(A)).toEqual([key])
  expect(await listed(B)).toEqual([])
  await store.remove(key)
  expect(readdirSync(folder)).toEqual([])
})

test('the check passes on a folder that can be written, and leaves nothing in it', async () => {
  await store.check()
  expect(readdirSync(folder)).toEqual([])
})

test('the check names a folder that does not exist, and does not make it', async () => {
  const missing = join(folder, 'not-mounted')
  await expect(createDiskStore(missing).check()).rejects.toThrow(missing)
  expect(existsSync(missing)).toBe(false)
})

// Root may write anywhere, so there is nothing to refuse.
test.skipIf(process.getuid?.() === 0)('the check names a folder that cannot be written', async () => {
  chmodSync(folder, 0o500)
  await expect(store.check()).rejects.toThrow(folder)
})
