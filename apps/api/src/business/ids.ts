import { DrizzleQueryError, eq, getTableName } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { FastifyRequest } from 'fastify'
import pg from 'pg'
import type { Member } from '../auth/guard.ts'
import type { Tx } from '../db/client.ts'
import { ApiError, sqlstateOf } from '../errors.ts'

/** The person who makes the request. For a route whose access is `member` or a permission. */
export function memberOf(request: FastifyRequest): Member {
  if (!request.member) throw new Error('The route has no member: its access is not one of a company')
  return request.member
}

/** What an object that does not exist answers, and one of someone else. */
export function notFound(): ApiError {
  return new ApiError(404, 'NOT_FOUND')
}

/** Refuses a change that was made from another version of an object than the current one, read under its lock. */
export function versionGuard(sent: number, current: number): void {
  if (sent !== current) throw new ApiError(409, 'CHANGED_MEANWHILE')
}

/** A table of objects whose ids the client makes: who made each, and the SHA-256 of what was sent, if it is kept. */
type CreatedTable = PgTable & { id: AnyPgColumn } & ({ ownerId: AnyPgColumn } | { createdBy: AnyPgColumn }) & {
    sha256?: AnyPgColumn
    bodySha256?: AnyPgColumn
  }

/** `existing` when the same person sent the same object before: the route then answers it with 200, not 201. */
export type Created = 'created' | 'existing'

/**
 * Creates an object under an id that the client made, once: a request that is sent again, or twice at the same moment,
 * finds the object of the first. An id that the company uses otherwise is refused with 409 `ID_ALREADY_USED`, which says
 * nothing more: by someone else, or by the same person for another content. What another company does with the same id
 * plays no part, and nothing tells of it: every key starts with the company.
 *
 * `insert` writes the row of `table`, with this id and this owner, and all that goes with it, through the transaction
 * that it is given. That is a savepoint of `tx`: when `insert` fails, nothing of it stays. It is not called for an
 * object that exists, so what would refuse a new one belongs in it.
 *
 * Give `bodySha256` exactly when the table keeps one: the SHA-256 of a file, or of the `canonicalJson` of the body.
 */
export async function createOnce(
  tx: Tx,
  object: { table: CreatedTable; id: string; ownerId: string; bodySha256?: Buffer },
  insert: (tx: Tx) => Promise<void>,
): Promise<Created> {
  if (await isStored(tx, object)) return 'existing'
  try {
    await tx.transaction(insert)
    return 'created'
  } catch (error) {
    // Without an answer of the database or of the code, there may be no transaction left to ask.
    if (!(error instanceof ApiError) && sqlstateOf(error) === undefined) throw error
    // The same request may have ended meanwhile. This one was then refused for what the other one did.
    if (await isStored(tx, object)) return 'existing'
    // Its row cannot be seen when the transaction reads as of an earlier moment, but the id is taken.
    if (constraintOf(error) === `${getTableName(object.table)}_pkey`) throw idAlreadyUsed()
    throw error
  }
}

/** Whether the object is there already, as the same person sent it. Throws when its id is used otherwise. */
async function isStored(tx: Tx, object: Parameters<typeof createOnce>[1]): Promise<boolean> {
  const { table, id, ownerId, bodySha256 } = object
  const owner = 'ownerId' in table ? table.ownerId : table.createdBy
  const sha256 = table.bodySha256 ?? table.sha256
  const [stored] = await tx
    .select({ owner, ...(sha256 && { sha256 }) })
    .from(table as PgTable)
    .where(eq(table.id, id))
  if (!stored) return false
  const sent = bodySha256?.toString('hex')
  const kept = Buffer.isBuffer(stored.sha256) ? stored.sha256.toString('hex') : undefined
  if (stored.owner !== ownerId || kept !== sent) throw idAlreadyUsed()
  return true
}

function idAlreadyUsed(): ApiError {
  return new ApiError(409, 'ID_ALREADY_USED')
}

/** The constraint that a statement broke, if that is why it failed. */
function constraintOf(error: unknown): string | undefined {
  const cause = error instanceof DrizzleQueryError ? error.cause : error
  return cause instanceof pg.DatabaseError ? cause.constraint : undefined
}
