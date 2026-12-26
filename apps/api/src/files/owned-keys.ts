import { eq } from 'drizzle-orm'
import { lookAsset } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { fileRemoval, receipt, receiptPage } from '../db/expense-schema.ts'

/**
 * Every table whose rows name a file of the store. `leaving` marks the one whose files are to be removed: it is no loss
 * when they are gone already.
 */
export const KEY_OWNERS = [
  { table: receipt, leaving: false },
  { table: receiptPage, leaving: false },
  { table: lookAsset, leaving: false },
  { table: fileRemoval, leaving: true },
] as const

/** The object keys that the rows of a company name: those of the files it needs, and those of files to be removed. */
export async function ownedKeys(tx: Tx, companyId: string): Promise<{ needed: Set<string>; leaving: Set<string> }> {
  const keys = { needed: new Set<string>(), leaving: new Set<string>() }
  for (const { table, leaving } of KEY_OWNERS) {
    const rows = await tx.select({ objectKey: table.objectKey }).from(table).where(eq(table.companyId, companyId))
    const found = leaving ? keys.leaving : keys.needed
    for (const { objectKey } of rows) found.add(objectKey)
  }
  return keys
}
