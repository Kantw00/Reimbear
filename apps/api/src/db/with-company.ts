import { sql } from 'drizzle-orm'
import pg from 'pg'
import { normalizeDomain } from '../auth/email-address.ts'
import { createTx, type Db, type Tx } from './client.ts'
import { canonicalUuid } from './uuid.ts'

/**
 * Runs `fn` in a transaction that sees and changes the rows of one company only. This is the only way to reach
 * business tables: outside it, row-level security hides every row and refuses every new one.
 *
 * The company is set for the transaction alone, so the connection goes back to the pool without it. It must never
 * be set for a whole session (`SET app.company_id`, or `set_config` with `false`): the next request to get that
 * connection would read this company's rows.
 *
 * `tx` works until `fn` resolves or rejects, and refuses every query from that moment on. The connection may by
 * then serve another company, and such a query would run inside that company's transaction. A late query is not
 * only one that nobody awaited: in a `Promise.all`, the first branch that fails ends the transaction while the
 * other branches are still running, and their next query on `tx` is refused. A query that had already been sent
 * when `fn` settled still runs, before the commit or the rollback.
 *
 * A query that fails undoes the whole transaction, even when `fn` catches its error: the call then rejects with
 * `TransactionLost`. To go on after a query that may fail, run it in a savepoint, with `tx.transaction`.
 */
export async function withCompany<T>(db: Db, companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const value = canonicalUuid(companyId, 'The company id')
  return inScope(db, { name: 'withCompany', setting: 'app.company_id', value }, fn)
}

/**
 * Runs `fn` in a transaction that reads what a person is in every company: the memberships of that person, and the
 * enabled providers that know them. Of the other rows that belong to a company, it sees only the settings, in every
 * scope of the identity role: three columns (`company_id`, `sso_required`, `locale`) of every company, so a query on
 * them names the companies that it means. It writes nothing. `authDb` is the handle of the identity role, and `tx`
 * works as in `withCompany`.
 */
export async function withPerson<T>(authDb: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const value = canonicalUuid(userId, 'The user id')
  return inScope(authDb, { name: 'withPerson', setting: 'app.user_id', value, readOnly: true }, fn)
}

/**
 * Runs `fn` in a transaction that reads which providers serve a verified domain, in every company: the enabled ones,
 * and that domain. Of the other rows that belong to a company, it sees only the same three columns of the settings of
 * every company as `withPerson`. It writes nothing. `authDb` is the handle of the identity role, and `tx` works as in
 * `withCompany`. The domain must be as `normalizeDomain` returns it, which is how domains are stored.
 */
export async function withSsoDomain<T>(authDb: Db, domain: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (normalizeDomain(domain) !== domain) throw new Error('The domain is not valid')
  return inScope(authDb, { name: 'withSsoDomain', setting: 'app.sso_domain', value: domain, readOnly: true }, fn)
}

/**
 * Makes the other transactions that call this for the same company wait until this one ends. A change that the
 * database checks at commit (a role, emergency access, a provider, a domain, mandatory single sign-on) starts with
 * it: the check writes the row of the company, and taking that row after the lock of the activity log could make two
 * requests wait for each other. Rows that only refer to the company, such as a session, are not held up.
 */
export async function lockCompany(tx: Tx, companyId: string): Promise<void> {
  const company = canonicalUuid(companyId, 'The company id')
  await tx.execute(sql`select id from auth.company where id = ${company} for no key update`)
}

/** A scope whose `fn` returned normally although one of its queries had failed. Nothing that it did was saved. */
export class TransactionLost extends Error {
  override readonly name = 'TransactionLost'

  constructor(scopeName: string) {
    super(`Nothing that this ${scopeName} call did was saved: one of its queries had failed`)
  }
}

/** What a scope sets for its transaction, and the function that opens it, which its errors name. */
type Scope = {
  name: string
  setting: 'app.company_id' | 'app.user_id' | 'app.sso_domain'
  value: string
  readOnly?: boolean
}

async function inScope<T>(db: Db, scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  // A transaction would also be accepted by the code below, as a savepoint. The company set inside a savepoint
  // stays after it is released, so the outer transaction would go on with the wrong company.
  if (!(db.$client instanceof pg.Pool)) throw new Error(`${scope.name} needs the database handle, not a transaction`)
  const client = await db.$client.connect()
  let connectionLost = false
  // The server can close a connection between two queries, as it does to a transaction left idle too long. The
  // connection reports it here, and without a listener that event stops the process. The next query fails.
  const onConnectionError = () => {
    connectionLost = true
  }
  client.on('error', onConnectionError)
  let ended = false
  // What `tx` reaches the connection through. Drizzle calls nothing but `query` on a connection.
  const untilEnded = {
    query: (config: pg.QueryConfig, values?: unknown[]): Promise<pg.QueryResult> =>
      ended
        ? Promise.reject(new Error(`This query was made after its ${scope.name} call had ended`))
        : client.query(config, values),
  } as unknown as pg.PoolClient
  // Starts and ends the transaction, on the connection itself. It never leaves this function.
  const control = createTx(db, client)
  try {
    // The activity log, the company keys and the checks at commit wait for another transaction and then read what it
    // committed, which this level allows and a stricter one refuses.
    const begin = sql`begin isolation level read committed`
    await control.execute(scope.readOnly ? sql`${begin} read only` : begin)
    let result: T
    let ending: string
    try {
      await control.execute(sql`select set_config(${scope.setting}, ${scope.value}, true)`)
      result = await fn(createTx(db, untilEnded))
      ended = true
      ending = (await control.execute(sql`commit`)).command
    } catch (error) {
      ended = true
      // If the connection is lost, closing it undoes the transaction, and the first error is the one to report.
      await control.execute(sql`rollback`).catch(() => {
        connectionLost = true
      })
      throw error
    }
    // PostgreSQL answers the commit of a failed transaction with ROLLBACK, and with no error.
    if (ending !== 'COMMIT') throw new TransactionLost(scope.name)
    return result
  } finally {
    ended = true
    client.removeListener('error', onConnectionError)
    // A connection that was lost or could not be rolled back is closed, not handed to the next request.
    client.release(connectionLost)
  }
}
