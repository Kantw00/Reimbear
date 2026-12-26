import { Resolver } from 'node:dns/promises'
import { createGeoapifyMaps, type Maps } from '@reimbear/maps'
import { createClaudeReader, type ReceiptReader } from '@reimbear/reading'
import { type AuditLog, createAuditLog } from './audit/log.ts'
import { createRateLimiter, type RateLimiter } from './auth/rate-limit.ts'
import { createSessions, type Sessions } from './auth/sessions.ts'
import { createDnsLookup, type Lookup } from './auth/sso/net-guard.ts'
import type { Config } from './config.ts'
import { createDb, type Db } from './db/client.ts'
import { createDiskStore } from './files/disk.ts'
import type { FileStore } from './files/store.ts'
import { createOutbox, type Outbox } from './jobs/outbox.ts'
import type { ErrorLog } from './jobs/queue.ts'
import { createRenderer, type Renderer } from './preview/render.ts'

/** What every route is given. */
export type Deps = {
  config: Config
  /** The handle of the business role, `reimbear_app`. */
  db: Db
  /** The handle of the identity role, `reimbear_auth`. */
  authDb: Db
  audit: AuditLog
  sessions: Sessions
  limiter: RateLimiter
  outbox: Outbox
  /** Holds files that are encrypted already, with `encryptStream` or `sealBytes`. */
  files: FileStore
  /** Opens the files that people send. Nothing else does. */
  renderer: Renderer
  /** What reads receipts with a key, on the account that the key belongs to. */
  readerFor: (settings: { apiKey: string }) => ReceiptReader
  /** What finds addresses and measures ways with a key, on the account that the key belongs to. */
  mapsFor: (settings: { apiKey: string }) => Maps
  /** Reads the TXT records of a name, which prove that a company owns a domain. */
  resolveTxt: (name: string) => Promise<string[][]>
  /** Finds the addresses of an identity provider. */
  lookup: Lookup
  /** Where what concerns no request is reported, such as the failure of a periodic task. */
  log: ErrorLog
}

/** A DNS server that does not answer must not hold a request for long. */
const DNS_LIMITS = { timeout: 2_000, tries: 2 }

/**
 * Makes what the server and its commands share. It opens no connection by itself: each pool does at its first query.
 * The options replace what asks the DNS. End with `closeDeps`.
 */
export function createDeps(
  config: Config,
  log: ErrorLog,
  options: { resolveTxt?: Deps['resolveTxt']; lookup?: Deps['lookup'] } = {},
): Deps {
  const authDb = createDb(config.authDatabaseUrl)
  return {
    config,
    db: createDb(config.databaseUrl),
    authDb,
    audit: createAuditLog(config.secretKey),
    sessions: createSessions(authDb),
    limiter: createRateLimiter(authDb, config.secretKey),
    outbox: createOutbox(authDb, config.secretKey, log),
    files: createDiskStore(config.filesDir),
    renderer: createRenderer({ socket: config.previewSocket }),
    readerFor: createClaudeReader,
    mapsFor: createGeoapifyMaps,
    resolveTxt: options.resolveTxt ?? ((name) => new Resolver(DNS_LIMITS).resolveTxt(name)),
    lookup: options.lookup ?? createDnsLookup(),
    log,
  }
}

/** Stops opening files, then ends the two pools of connections, after the queries that are running. */
export async function closeDeps(deps: Deps): Promise<void> {
  await deps.renderer.stop()
  await Promise.all([deps.db.$client.end(), deps.authDb.$client.end()])
}
