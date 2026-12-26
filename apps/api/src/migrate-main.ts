import { loadMigrationConfig, type MigrationConfig } from './config.ts'
import { MigrationError, migrate } from './db/migrate.ts'

// Brings the database to the current version, then exits. It runs before the server and apart from it, so that the
// server, which stays reachable for as long as it runs, never holds the password of the owner of the database.

type Command = { config: MigrationConfig; rolesOnly: boolean }

/** Reads the arguments and the environment. A mistake in them is for the operator to fix, and is one line long. */
function readCommand(): Command | undefined {
  try {
    const args = process.argv.slice(2)
    if (args.some((arg) => arg !== '--roles-only')) throw new Error('The only argument is --roles-only')
    return { config: loadMigrationConfig(process.env), rolesOnly: args.length > 0 }
  } catch (error) {
    process.stderr.write(`Configuration error: ${error instanceof Error ? error.message : String(error)}\n`)
    return undefined
  }
}

/**
 * The SQLSTATE of a database error, or the code of a system error such as ECONNREFUSED, looked for in the error and
 * then in its causes. The message is left out on purpose: it can hold values from the database or its address.
 */
function errorCode(error: unknown): string {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && typeof current.code === 'string' && /^[A-Z0-9_]+$/.test(current.code)) return current.code
  }
  return 'without a code'
}

const command = readCommand()
if (command === undefined) {
  process.exitCode = 1
} else {
  const { config, rolesOnly } = command
  try {
    await migrate(config.ownerDatabaseUrl, config.roles, { rolesOnly })
    process.stdout.write(rolesOnly ? 'Roles updated\n' : 'Migrations applied\n')
  } catch (error) {
    const place = error instanceof MigrationError ? ` in the migration ${error.file}` : ''
    process.stderr.write(`Database error ${errorCode(error)}${place}\n`)
    process.exitCode = 1
  }
}
