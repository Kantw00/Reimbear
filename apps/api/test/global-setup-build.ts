import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

/**
 * Builds the package, and those it needs, once before any test file runs. Several files run what is in `dist`, and
 * files that each built it would break one another.
 */
export default function setup(): void {
  const packageDirectory = join(import.meta.dirname, '..')
  try {
    execFileSync('pnpm', ['--filter', '@reimbear/api...', 'build'], {
      cwd: packageDirectory,
      encoding: 'utf8',
      stdio: 'pipe',
    })
  } catch (error) {
    // The compiler reports its errors on stdout, which the error does not show by itself.
    const output = error instanceof Error && 'stdout' in error ? String(error.stdout) : ''
    throw new Error(`The build failed\n${output}`, { cause: error })
  }
}
