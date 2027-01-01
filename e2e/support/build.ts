import { readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

const REPOSITORY = join(import.meta.dirname, '..', '..')

/** What the build of the web app is made from. A package that it does not hold changes nothing in it. */
const SOURCES = [
  'apps/web/index.html',
  'apps/web/vite.config.ts',
  'apps/web/public',
  'apps/web/src',
  ...['core', 'exports', 'payments', 'theme'].map((name) => `packages/${name}/src`),
]
const IS_TEST = /\.test\.tsx?$/

/**
 * What is wrong with the build that the tests are about to open, or null. The server runs from source and the web app
 * from its build, so an old one shows pages that the source no longer has.
 */
export async function buildProblem(repository = REPOSITORY): Promise<string | null> {
  const built = await stat(join(repository, 'apps/web/dist/index.html')).catch(() => null)
  if (built === null) return 'The web app is not built. Run: pnpm build'
  for (const source of SOURCES) {
    const newer = await newerThan(join(repository, source), built.mtimeMs)
    if (newer !== null) {
      return `The build of the web app is older than ${relative(repository, newer)}. Run: pnpm build`
    }
  }
  return null
}

/** A file at this path or below it that changed after a time. */
async function newerThan(path: string, time: number): Promise<string | null> {
  const found = await stat(path).catch(() => null)
  if (found === null) return null
  if (!found.isDirectory()) return found.mtimeMs > time ? path : null
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || IS_TEST.test(entry.name)) continue
    const file = join(entry.parentPath, entry.name)
    if ((await stat(file)).mtimeMs > time) return file
  }
  return null
}
