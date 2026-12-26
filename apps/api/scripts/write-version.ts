// Writes the version of Reimbear, and the commit that it is built from, beside the built server.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/**
 * The commit that a clone is at, or null when that cannot be told: the code came without Git, or the folder is a
 * second worktree. It is read from the files of Git, because the image is built where the program Git is not.
 */
export function commitOf(repository: string): string | null {
  const read = (name: string) => {
    const path = join(repository, '.git', name)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }
  const head = read('HEAD').trim()
  if (COMMIT.test(head)) return head

  const branch = /^ref: (refs\/heads\/.+)$/.exec(head)?.[1]
  if (branch === undefined) return null
  // A branch has a file of its own. Git moves the names of many into one file, and a newer own file goes first.
  const own = read(branch).trim()
  const packed = read('packed-refs')
    .split('\n')
    .find((line) => line.endsWith(` ${branch}`))
    ?.split(' ')[0]
  return [own, packed].find((commit) => commit !== undefined && COMMIT.test(commit)) ?? null
}

if (import.meta.main) {
  const root = join(import.meta.dirname, '../../..')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
  const file = join(import.meta.dirname, '../dist/version.json')
  writeFileSync(file, JSON.stringify({ version, commit: commitOf(root) }))
}
