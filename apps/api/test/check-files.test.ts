import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm/sql'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { lookAsset } from '../src/db/accounting-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { fileRemoval, receipt, receiptPage } from '../src/db/expense-schema.ts'
import { closeDeps, createDeps } from '../src/deps.ts'
import { createDiskStore } from '../src/files/disk.ts'
import { KEY_OWNERS } from '../src/files/owned-keys.ts'
import { orphansPassIsSuspended } from '../src/files/restored.ts'
import { type FileStore, newObjectKey } from '../src/files/store.ts'
import { cleanupTasks } from '../src/receipts/cleanup.ts'
import { insertCompany, insertMember, insertPerson } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { quiet } from './valid-env.ts'

const command = join(import.meta.dirname, '..', 'dist', 'cli', 'check-files.js')
const DAY_MS = 86_400_000
const SHA256 = createHash('sha256').update('a file').digest()

let database: TestDatabase
let superDb: Db
let folder: string
let store: FileStore
/** What the server and its commands are given. */
let env: Record<string, string>
let company: string
let owner: string

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
})

afterAll(async () => {
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'reimbear-check-files-'))
  store = createDiskStore(folder)
  env = {
    ...quiet,
    DATABASE_URL: database.appUrl,
    AUTH_DATABASE_URL: database.authUrl,
    JOBS_DATABASE_URL: database.jobsUrl,
    FILES_DIR: folder,
  }
  company = await insertCompany(superDb, 'Acme')
  owner = (await insertPerson(superDb, 'Ada')).id
  await insertMember(superDb, company, owner, ['employee'])
})

afterEach(async () => {
  // Every test starts with a database whose files are all there.
  for (const table of [receiptPage, receipt, lookAsset, fileRemoval]) await superDb.delete(table)
  rmSync(folder, { recursive: true, force: true })
})

/** Runs the command that an operator runs. */
function run(args: string[] = [], changed: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [command, ...args], {
    env: { ...env, ...changed },
    encoding: 'utf8',
  })
  return { status, stdout, stderr }
}

const pathOf = (objectKey: string) => {
  const [companyId = '', fileId = ''] = objectKey.split('/')
  return join(folder, companyId, fileId.slice(0, 2), fileId)
}

/** Stores a file that was written some days ago. */
async function storeFile(objectKey: string, daysAgo = 0): Promise<string> {
  await store.put(objectKey, Readable.from([Buffer.from('a file')]))
  const writtenAt = new Date(Date.now() - daysAgo * DAY_MS)
  utimesSync(pathOf(objectKey), writtenAt, writtenAt)
  return objectKey
}

/** Adds a receipt, and returns its id. Its file is not stored. */
async function insertReceipt(objectKey: string): Promise<string> {
  const id = randomUUID()
  await superDb.insert(receipt).values({
    id,
    companyId: company,
    ownerId: owner,
    originalName: 'lunch.pdf',
    mediaType: 'application/pdf',
    byteSize: 6,
    sha256: SHA256,
    objectKey,
  })
  return id
}

/** Makes one key for each table that owns some, with its row. */
async function insertOwners(): Promise<{ needed: string[]; toRemove: string }> {
  const [ofReceipt, ofPage, ofLook, toRemove] = [1, 2, 3, 4].map(() => newObjectKey(company)) as [
    string,
    string,
    string,
    string,
  ]
  const receiptId = await insertReceipt(ofReceipt)
  await superDb
    .insert(receiptPage)
    .values({ companyId: company, receiptId, page: 1, objectKey: ofPage, width: 1, height: 1, byteSize: 6 })
  await superDb
    .insert(lookAsset)
    .values({ companyId: company, kind: 'icon', objectKey: ofLook, width: 1, height: 1, sha256: SHA256, byteSize: 6 })
  await superDb
    .insert(fileRemoval)
    .values({ companyId: company, objectKey: toRemove, reason: 'deleted', removeAfter: new Date(Date.now() + DAY_MS) })
  return { needed: [ofReceipt, ofPage, ofLook], toRemove }
}

/** The files that are to be removed, with the days until then. */
async function removals(): Promise<{ objectKey: string; reason: string; days: number }[]> {
  const rows = await superDb.select().from(fileRemoval)
  return rows.map(({ objectKey, reason, removeAfter }) => ({
    objectKey,
    reason,
    days: Math.round((removeAfter.getTime() - Date.now()) / DAY_MS),
  }))
}

test('every table that has a key of a file counts as an owner', async () => {
  const { rows } = await superDb.execute<{ name: string }>(sql`
    select table_schema || '.' || table_name as name from information_schema.columns
    where column_name = 'object_key' order by name`)
  const owners = KEY_OWNERS.map(({ table }) => getTableConfig(table)).map(({ schema, name }) => `${schema}.${name}`)
  expect(owners.sort()).toEqual(rows.map(({ name }) => name))
})

test('files that all have an owner, and rows that all have their file, leave nothing to say', async () => {
  const { needed, toRemove } = await insertOwners()
  for (const key of [...needed, toRemove]) await storeFile(key, 3)
  expect(run()).toEqual({ status: 0, stdout: 'Missing files: 0\nFiles that nobody owns: 0\n', stderr: '' })
})

test('a file that a row names and the store does not hold is missing, unless it was to be removed anyway', async () => {
  const { needed } = await insertOwners()
  const { status, stdout } = run()
  const lines = stdout.trimEnd().split('\n')
  expect(status).toBe(0)
  expect(lines.slice(0, 3).sort()).toEqual(needed.map((key) => `missing ${key}`).sort())
  expect(lines.slice(3)).toEqual(['Missing files: 3', 'Files that nobody owns: 0'])
})

test('a file that no row names is listed with its day, also when the database does not know its company', async () => {
  const orphan = await storeFile(newObjectKey(company))
  const ofUnknownCompany = await storeFile(newObjectKey(randomUUID()))
  const day = new Date().toISOString().slice(0, 10)
  const { status, stdout } = run()
  const lines = stdout.trimEnd().split('\n')
  expect(status).toBe(0)
  expect(lines.slice(0, 2).sort()).toEqual([`orphan ${orphan} ${day}`, `orphan ${ofUnknownCompany} ${day}`].sort())
  expect(lines.slice(2)).toEqual(['Missing files: 0', 'Files that nobody owns: 2'])
  // Looking changes nothing.
  expect(await removals()).toEqual([])
})

test('after a restore, the clean-up is suspended until an operator has confirmed the list', async () => {
  expect(run(['--suspend'])).toEqual({ status: 0, stdout: '', stderr: '' })
  expect(await orphansPassIsSuspended(folder)).toBe(true)
  // A second restore over the same files does the same.
  expect(run(['--suspend']).status).toBe(0)

  expect(run().stdout).toContain('The clean-up of files that nobody owns is suspended')
  expect(await orphansPassIsSuspended(folder)).toBe(true)

  const { status, stdout } = run(['--confirm'])
  expect(status).toBe(0)
  expect(stdout).toContain('The clean-up runs again.')
  expect(await orphansPassIsSuspended(folder)).toBe(false)
})

test('confirming the list removes the mark of a restore that was killed at its very end', async () => {
  const mark = join(folder, '.restoring')
  writeFileSync(mark, '7000000000000000000\n')
  run(['--suspend'])
  expect(run().status).toBe(0)
  expect(existsSync(mark)).toBe(true)
  expect(run(['--confirm']).status).toBe(0)
  expect(existsSync(mark)).toBe(false)
})

test('confirming the list puts aside every file older than a day that nobody owns, for 30 days', async () => {
  run(['--suspend'])
  // More than the 20 at which the daily clean-up stops.
  const orphans = await Promise.all(Array.from({ length: 21 }, () => storeFile(newObjectKey(company), 2)))
  // An upload that is under way has a file and no row yet.
  const recent = await storeFile(newObjectKey(company), 23 / 24)
  const ofUnknownCompany = await storeFile(newObjectKey(randomUUID()), 2)
  const owned = newObjectKey(company)
  await insertReceipt(owned)
  await storeFile(owned, 2)

  expect(run(['--confirm']).stdout).toContain('Files to be removed in 30 days: 21')
  const aside = await removals()
  expect(aside.map(({ objectKey }) => objectKey).sort()).toEqual(orphans.sort())
  for (const { reason, days } of aside) expect({ reason, days }).toEqual({ reason: 'orphan', days: 30 })
  // Nothing has left the store.
  for (const key of [...orphans, recent, ofUnknownCompany, owned]) expect(existsSync(pathOf(key))).toBe(true)
  // Confirming again puts nothing aside twice.
  run(['--confirm'])
  expect(await removals()).toHaveLength(21)
})

test('a database restored alone on the files of an installation loses none of them', async () => {
  const orphan = await storeFile(newObjectKey(company), 400)
  run(['--suspend'])
  const deps = createDeps(loadConfig(env), { error: () => {} })
  try {
    // Everything that cleans up files must ask whether it is suspended.
    for (const task of cleanupTasks(deps)) await task.run()
  } finally {
    await closeDeps(deps)
  }
  expect(await removals()).toEqual([])
  expect(existsSync(pathOf(orphan))).toBe(true)
})

test('what goes wrong is said in one line, without a value', () => {
  const usage = { status: 1, stdout: '', stderr: 'Usage: check-files.js [--confirm | --suspend]\n' }
  expect(run(['--confirm', '--suspend'])).toEqual(usage)
  expect(run(['--delete'])).toEqual(usage)
  expect(run([], { MAIL_FROM: '' })).toEqual({
    status: 1,
    stdout: '',
    stderr: 'Configuration error: MAIL_FROM is required\n',
  })
  const missingFolder = run([], { FILES_DIR: join(folder, 'nowhere') })
  expect(missingFolder).toEqual({ status: 1, stdout: '', stderr: 'The files could not be checked (ENOENT)\n' })
  const wrongPassword = new URL(database.appUrl)
  wrongPassword.password = 'wrong'
  expect(run([], { DATABASE_URL: wrongPassword.href })).toEqual({
    status: 1,
    stdout: '',
    stderr: 'The files could not be checked (28P01)\n',
  })
})
