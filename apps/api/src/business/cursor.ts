import { createHash } from 'node:crypto'
import { type AnyColumn, type SQL, sql } from 'drizzle-orm'
import { ApiError } from '../errors.ts'

/**
 * Where a page of a list ended: the time of its last row, as `cursorTime` reads it, and its id, which tells apart the
 * rows of the same moment. The next page is where `(time, id) < (at::timestamptz, id::uuid)`, in descending order of
 * both.
 */
export type Position = { at: string; id: string }

/**
 * Reads a time to the microsecond, as PostgreSQL holds it. A `Date` stops at the millisecond: a page that starts from
 * one would leave out the other rows of that millisecond.
 */
export function cursorTime(column: AnyColumn): SQL<string> {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

const CHECK_BYTES = 6
const CONTENT = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

/**
 * Writes a position as the text that a client sends back to get the next page. It is not secret and proves nothing: a
 * list never shows more than what the person may see, wherever it starts.
 */
export function encodeCursor({ at, id }: Position): string {
  const content = Buffer.from(`${at} ${id}`, 'utf8')
  return Buffer.concat([checkOf(content), content]).toString('base64url')
}

/** Reads what `encodeCursor` wrote. Anything else is refused as an invalid request. */
export function decodeCursor(text: string): Position {
  const bytes = Buffer.from(text, 'base64url')
  const content = bytes.subarray(CHECK_BYTES)
  const [, at, id] = CONTENT.exec(content.toString('utf8')) ?? []
  // Decoding skips the characters that it does not know. Encoding again tells whether any were there.
  const isWhole = bytes.toString('base64url') === text && checkOf(content).equals(bytes.subarray(0, CHECK_BYTES))
  if (!isWhole || at === undefined || id === undefined || !isMoment(at)) throw new ApiError(400, 'INVALID_REQUEST')
  return { at, id }
}

/** It finds a cursor that was cut or changed on its way. */
function checkOf(content: Buffer): Buffer {
  return createHash('sha256').update(content).digest().subarray(0, CHECK_BYTES)
}

/** Tells a day and an hour that exist from others, such as 30 February, which the database would fail on. */
function isMoment(at: string): boolean {
  const date = new Date(at)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 23) === at.slice(0, 23)
}
