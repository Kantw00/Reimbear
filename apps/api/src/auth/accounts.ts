import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { authUser } from '../db/auth-schema.ts'
import type { Db, Tx } from '../db/client.ts'
import type { Locale } from '../jobs/email.ts'
import type { EmailAddress } from './email-address.ts'
import { parseName } from './names.ts'

export type Account = { id: string; name: string; locale: Locale; verified: boolean; hasPassword: boolean }

/**
 * The account of an address, in the form that `parseEmail` calls `normalized`, or null. An account whose address was
 * never `verified` is nobody's: anyone may have typed that address, so nothing is ever linked to the account.
 */
export async function findAccount(on: Db | Tx, normalized: string): Promise<Account | null> {
  const [account] = await on
    .select({
      id: authUser.id,
      name: authUser.name,
      locale: authUser.locale,
      verified: sql<boolean>`${isNotNull(authUser.emailVerifiedAt)}`,
      hasPassword: sql<boolean>`${isNotNull(authUser.passwordHash)}`,
    })
    .from(authUser)
    .where(eq(authUser.emailNormalized, normalized))
  return account ?? null
}

/**
 * Makes the account of someone who has just proved that the address is theirs, or returns null when a verified account
 * has it. This is the only way an account becomes usable without a click on an email.
 *
 * An account that has the address and never verified it is deleted, with its password, its sessions, its tokens and its
 * second factor: nothing that a stranger typed for the address of someone else survives.
 *
 * The caller reads the name with `parseName` first, to refuse or replace one that is not valid. This throws for it.
 */
export async function createVerifiedAccount(
  tx: Tx,
  input: { email: EmailAddress; name: string; locale: Locale; passwordHash: string | null },
): Promise<{ id: string } | null> {
  const { address, normalized } = input.email
  const name = parseName(input.name)
  if (name === null) throw new Error('The name is not valid')
  for (;;) {
    await tx.delete(authUser).where(and(eq(authUser.emailNormalized, normalized), isNull(authUser.emailVerifiedAt)))
    const [created] = await tx
      .insert(authUser)
      .values({
        email: address,
        emailNormalized: normalized,
        name,
        locale: input.locale,
        emailVerifiedAt: sql`now()`,
        passwordHash: input.passwordHash,
      })
      .onConflictDoNothing({ target: authUser.emailNormalized })
      .returning({ id: authUser.id })
    if (created) return created
    // An account was made for the address since the deletion. If nobody proved the address for it, it gives way too.
    if ((await findAccount(tx, normalized))?.verified) return null
  }
}
