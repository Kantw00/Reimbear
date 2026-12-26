import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Every declared route: `routes.test.ts` holds these lists to what the server declares. */
function declaredRoutes(): string[] {
  const folder = join(import.meta.dirname, 'route-snapshots')
  return readdirSync(folder)
    .flatMap((file) => JSON.parse(readFileSync(join(folder, file), 'utf8')) as string[])
    .map((line) => line.split(' | ')[0] ?? line)
}

/**
 * At the end of the whole suite, fails when a route answered no request: a route without a test is one whose faults
 * nobody will see. It says nothing when only some of the files ran.
 */
export default function setup(): () => void {
  const notes = mkdtempSync(join(tmpdir(), 'reimbear-routes-'))
  process.env.CALLED_ROUTES = notes
  return () => {
    try {
      const files = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.test.ts') && !file.startsWith('keycloak'))
        .map((file) => join(notes, file.replaceAll(/[\\/]/g, '__')))
      if (!files.every((file) => existsSync(file))) return
      const called = new Set(files.flatMap((file) => readFileSync(file, 'utf8').split('\n')))
      const missing = declaredRoutes().filter((route) => !called.has(route))
      if (missing.length > 0) throw new Error(`No test reaches these routes:\n${missing.join('\n')}`)
    } finally {
      rmSync(notes, { recursive: true, force: true })
    }
  }
}
