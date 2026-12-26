import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'

/**
 * Where the version is written: in the package.json at the root of the repository, for every package. The built server
 * runs without the repository, so its build writes the version beside this file, with the commit that it was built from.
 */
const FILE = extname(import.meta.filename) === '.js' ? 'version.json' : '../../../package.json'

const written = JSON.parse(readFileSync(join(import.meta.dirname, FILE), 'utf8')) as {
  version: string
  commit?: string | null
}

/** The version of Reimbear. */
export const VERSION = written.version

/**
 * Where this project publishes the source code of a build. Between two releases the code changes and the version does
 * not, so only the commit names what runs. Without it, the tag of the version is the best answer.
 */
export function publishedSource(version: string, commit: string | null): string {
  return `https://github.com/Kantw00/Reimbear/tree/${commit ?? `v${version}`}`
}

/** The source code of what runs here, as this project publishes it. */
export const PUBLISHED_SOURCE = publishedSource(VERSION, written.commit ?? null)
