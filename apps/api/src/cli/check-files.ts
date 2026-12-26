import { readdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { type Config, loadConfig } from '../config.ts'
import { authCompany } from '../db/auth-schema.ts'
import { createDb, type Db } from '../db/client.ts'
import { fileRemoval } from '../db/expense-schema.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import { errorCode } from '../error-code.ts'
import { createDiskStore } from '../files/disk.ts'
import { ownedKeys } from '../files/owned-keys.ts'
import { orphansPassIsSuspended, resumeOrphansPass, suspendOrphansPass } from '../files/restored.ts'
import { FileMissing, type FileStore } from '../files/store.ts'

// Compares the files of the store with the rows that name them, for an operator who has restored a backup.
//
//   check-files.js             lists the files that are missing and those that nobody owns, and changes nothing
//   check-files.js --confirm   lists them, puts those that nobody owns aside, to be removed in 30 days, and lets the
//                              daily clean-up of such files run again
//   check-files.js --suspend   turns that clean-up off: infra/restore.sh does it before it restores a database
//
// A file is named by its object key, which holds ids and nothing else.

const USAGE = 'Usage: check-files.js [--confirm | --suspend]'

const DAY_MS = 86_400_000

/** How long an operator has to notice that a file was needed after all. */
const DAYS_ASIDE = 30

/** The rows of one INSERT. PostgreSQL takes a limited number of values at once. */
const ROWS_AT_ONCE = 1000

type Orphan = { objectKey: string; storedAt: Date }
type Comparison = { missing: string[]; orphans: Orphan[] }

function readArguments(args: string[]): { confirm: boolean; suspend: boolean } | undefined {
  try {
    const options = { confirm: { type: 'boolean' }, suspend: { type: 'boolean' } } as const
    const { confirm = false, suspend = false } = parseArgs({ args, options }).values
    return confirm && suspend ? undefined : { confirm, suspend }
  } catch {
    return undefined
  }
}

async function isStored(files: FileStore, objectKey: string): Promise<boolean> {
  try {
    const file = await files.get(objectKey)
    file.destroy()
    return true
  } catch (error) {
    if (error instanceof FileMissing) return false
    throw error
  }
}

/**
 * Compares the files of one company with its rows. The files are listed first: a file is stored before its row, so one
 * that arrives meanwhile is not taken for a file without an owner. A key that is not in the list may be the one of a
 * file that came after it, so it is looked up again.
 */
async function compare(files: FileStore, db: Db, companyId: string): Promise<Comparison> {
  const stored = new Map<string, Orphan>()
  for await (const file of files.list(companyId)) stored.set(file.objectKey, file)
  const { needed, leaving } = await withCompany(db, companyId, (tx) => ownedKeys(tx, companyId))

  const missing: string[] = []
  for (const key of needed) if (!stored.has(key) && !(await isStored(files, key))) missing.push(key)
  const orphans = [...stored.values()].filter(({ objectKey }) => !needed.has(objectKey) && !leaving.has(objectKey))
  return { missing, orphans }
}

/** The companies that have files, as the names in the folder of the files tell. */
async function companiesWithFiles(filesDir: string): Promise<Set<string>> {
  const companies = new Set<string>()
  for (const name of await readdir(filesDir)) {
    try {
      // A file that was being written lies in the folder itself, and starts with the id of its company.
      companies.add(canonicalUuid(name.split('.', 1)[0] ?? '', 'The company id'))
    } catch {
      // Not a name that the store gives.
    }
  }
  return companies
}

/**
 * Puts the files that nobody owns aside, and returns how many. Those of the last day stay: an upload that is under way
 * has a file and no row yet. If they have no owner either, the daily clean-up finds them.
 */
async function putAside(db: Db, companyId: string, orphans: Orphan[]): Promise<number> {
  const now = Date.now()
  const removeAfter = new Date(now + DAYS_ASIDE * DAY_MS)
  const rows = orphans
    .filter(({ storedAt }) => now - storedAt.getTime() > DAY_MS)
    .map(({ objectKey }) => ({ companyId, objectKey, reason: 'orphan' as const, removeAfter }))
  if (rows.length === 0) return 0
  await withCompany(db, companyId, async (tx) => {
    for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
      await tx.insert(fileRemoval).values(rows.slice(start, start + ROWS_AT_ONCE))
    }
  })
  return rows.length
}

function say(line: string): void {
  process.stdout.write(`${line}\n`)
}

async function checkFiles(config: Config, db: Db, authDb: Db, confirm: boolean): Promise<void> {
  const { filesDir } = config
  const files = createDiskStore(filesDir)
  // The folder first, for the same reason as in `compare`.
  const withFiles = await companiesWithFiles(filesDir)
  const known = new Set((await authDb.select({ id: authCompany.id }).from(authCompany)).map(({ id }) => id))
  let missing = 0
  let orphans = 0
  let aside = 0
  for (const companyId of known.union(withFiles)) {
    const found = await compare(files, db, companyId)
    for (const objectKey of found.missing) say(`missing ${objectKey}`)
    for (const { objectKey, storedAt } of found.orphans) {
      say(`orphan ${objectKey} ${storedAt.toISOString().slice(0, 10)}`)
    }
    missing += found.missing.length
    orphans += found.orphans.length
    // The clean-up goes from company to company, so it never comes to one that the database does not know.
    if (confirm && known.has(companyId)) aside += await putAside(db, companyId, found.orphans)
  }
  say(`Missing files: ${missing}`)
  say(`Files that nobody owns: ${orphans}`)

  if (confirm) {
    await resumeOrphansPass(filesDir)
    say(`Files to be removed in ${DAYS_ASIDE} days: ${aside}`)
    say('The clean-up runs again.')
  } else if (await orphansPassIsSuspended(filesDir)) {
    say('The clean-up of files that nobody owns is suspended since a restore, until this list is confirmed.')
  }
}

async function main(): Promise<string | undefined> {
  const wanted = readArguments(process.argv.slice(2))
  if (wanted === undefined) return USAGE
  let config: Config
  try {
    config = loadConfig(process.env)
  } catch (error) {
    return `Configuration error: ${error instanceof Error ? error.message : String(error)}`
  }
  const db = createDb(config.databaseUrl)
  const authDb = createDb(config.authDatabaseUrl)
  try {
    if (wanted.suspend) await suspendOrphansPass(config.filesDir)
    else await checkFiles(config, db, authDb, wanted.confirm)
    return undefined
  } catch (error) {
    // The message of a database error can hold values.
    return `The files could not be checked (${errorCode(error)})`
  } finally {
    await Promise.all([db.$client.end(), authDb.$client.end()])
  }
}

const problem = await main()
if (problem !== undefined) {
  process.stderr.write(`${problem}\n`)
  process.exitCode = 1
}
