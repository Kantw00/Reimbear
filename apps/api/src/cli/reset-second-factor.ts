import { eq } from 'drizzle-orm'
import { findAccount } from '../auth/accounts.ts'
import { type EmailAddress, parseEmail } from '../auth/email-address.ts'
import { type Config, loadConfig } from '../config.ts'
import { authUser, recoveryCode, totp } from '../db/auth-schema.ts'
import { closeDeps, createDeps, type Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'

// Removes the second factor of a person who lost it with their recovery codes. An account can belong to several
// companies, so no administrator of one of them may do it: the operator of the server does.
//
//   docker compose exec app node dist/cli/reset-second-factor.js <email>
//
// It runs with the environment of the server. What it queues, the server sends and records in the activity logs.

/** What went wrong, in one line for the operator. */
class Refusal extends Error {}

function readArguments(args: string[]): string {
  const [email] = args
  if (email === undefined || args.length !== 1) throw new Refusal('Usage: reset-second-factor.js <email>')
  return email
}

function readConfig(): Config {
  try {
    return loadConfig(process.env)
  } catch (error) {
    throw new Refusal(`Configuration error: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Returns false when nobody has the address. An account that never proved it is nobody's, and is left as it is. */
async function resetSecondFactor(deps: Deps, { normalized }: EmailAddress): Promise<boolean> {
  return deps.authDb.transaction(async (tx) => {
    const account = await findAccount(tx, normalized)
    if (!account?.verified) return false
    const { id: userId, locale } = account
    // First, because it locks the person: a sign-in that is finishing ends before it, or finds its session over.
    await deps.sessions.revokeAllOf(tx, userId)
    await tx.delete(totp).where(eq(totp.userId, userId))
    await tx.delete(recoveryCode).where(eq(recoveryCode.userId, userId))
    await deps.outbox.queueWork(tx, { kind: 'account-event', userId, action: 'second-factor.reset-by-operator' })
    const recipients = await tx.select({ to: authUser.email }).from(authUser).where(eq(authUser.id, userId))
    for (const { to } of recipients) {
      await deps.outbox.queueEmail(tx, { to, locale, template: 'second-factor-changed', data: {} })
    }
    return true
  })
}

async function run(): Promise<void> {
  const email = parseEmail(readArguments(process.argv.slice(2)))
  const deps = createDeps(readConfig(), { error: (_fields, message) => process.stderr.write(`${message}\n`) })
  try {
    if (email && (await resetSecondFactor(deps, email))) {
      process.stdout.write(`The second factor of ${email.address} is reset. They enrol again at their next sign-in.\n`)
    } else {
      process.stdout.write('No account has this address.\n')
      process.exitCode = 1
    }
  } finally {
    await closeDeps(deps)
  }
}

try {
  await run()
} catch (error) {
  // The message of any other error can hold the address, or what a query was given.
  const reason = error instanceof Refusal ? error.message : `The second factor was not reset (${errorCode(error)})`
  process.stderr.write(`${reason}\n`)
  process.exitCode = 1
}
