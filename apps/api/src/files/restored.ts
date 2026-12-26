import { open, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { syncFolder } from './disk.ts'

// After a restore, the database may be older than the files: it does not know those that came later, and the daily
// clean-up would take them for files that nobody owns. A marker beside the files turns that part of the clean-up off,
// until an operator has looked at the list of `check-files`. It is with the files and not in the database, because it
// must be there before the first row is.

const markerIn = (filesDir: string) => join(filesDir, '.restored')

/** Turns the clean-up of files that nobody owns off. It holds after a power failure once this returns. */
export async function suspendOrphansPass(filesDir: string): Promise<void> {
  const marker = await open(markerIn(filesDir), 'w', 0o600)
  await marker.close()
  await syncFolder(filesDir)
}

/**
 * Tells whether files that nobody owns must be left alone. Whatever removes such files, or puts them aside, asks this
 * first. An error other than a missing marker is thrown, so that nothing is removed on a doubt.
 */
export async function orphansPassIsSuspended(filesDir: string): Promise<boolean> {
  try {
    await stat(markerIn(filesDir))
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

/**
 * Turns it on again. The mark that `infra/restore.sh` keeps while it works goes too: it can stay when the script is
 * killed at the very end, and must not make a later restore take the files for the rest of an unfinished one.
 */
export async function resumeOrphansPass(filesDir: string): Promise<void> {
  await rm(join(filesDir, '.restoring'), { force: true })
  await rm(markerIn(filesDir), { force: true })
}
