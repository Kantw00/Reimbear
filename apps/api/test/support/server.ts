import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { inject } from 'vitest'
import type { declaredRoutes } from '../../src/auth/access.ts'
import { startBackgroundWork } from '../../src/background.ts'
import { loadConfig } from '../../src/config.ts'
import type { Deps } from '../../src/deps.ts'
import { buildServer } from '../../src/server.ts'
import { quiet } from '../valid-env.ts'
import { type Mailbox, mailboxAt } from './mailpit.ts'
import type { TestDatabase } from './postgres.ts'

/**
 * Sends a request as the web app does: from the public origin, unless `origin` names another one or is null for none.
 * `company` is the value of `X-Company-Id`, and `ip` the address of the client.
 */
export type Call = (
  method: string,
  url: string,
  options?: {
    cookie?: string | undefined
    company?: string | undefined
    body?: unknown
    ip?: string | undefined
    origin?: string | null | undefined
    headers?: Record<string, string> | undefined
  },
) => Promise<LightMyRequestResponse>

/**
 * Starts the server on a test database, without a port: `call` reaches it. `beforeReady` adds routes to it. With
 * `background`, emails are sent, and `mailbox` reads them. `env` is what the server was built from. Files go to a folder
 * that `stop` removes, and are opened in a child process. The web app is that of `test/fixtures/web`.
 */
export async function startTestServer(
  database: TestDatabase,
  options: {
    env?: Record<string, string>
    background?: boolean
    build?: Parameters<typeof buildServer>[1]
    beforeReady?: (app: FastifyInstance) => void
  } = {},
): Promise<{
  app: FastifyInstance
  deps: Deps
  mailbox: Mailbox
  env: Record<string, string>
  call: Call
  stop(): Promise<void>
}> {
  const mail = inject('mail')
  const files = mkdtempSync(join(tmpdir(), 'reimbear-files-'))
  const removeFiles = () => rmSync(files, { recursive: true, force: true })
  const env: Record<string, string> = {
    ...quiet,
    DATABASE_URL: database.appUrl,
    AUTH_DATABASE_URL: database.authUrl,
    JOBS_DATABASE_URL: database.jobsUrl,
    SMTP_URL: mail.smtpUrl,
    FILES_DIR: files,
    PREVIEW_SOCKET: '',
    WEB_ROOT: join(import.meta.dirname, '..', 'fixtures', 'web'),
    ...options.env,
  }
  const app = await buildServer(loadConfig(env), options.build)
  try {
    options.beforeReady?.(app)
    await app.ready()
  } catch (error) {
    await app.close()
    removeFiles()
    throw error
  }

  const { config, outbox } = app.deps
  const work = options.background
    ? await startBackgroundWork({ config, outbox, log: app.log, queueOptions: { pollingIntervalSeconds: 0.5 } })
    : undefined

  const call: Call = (method, url, { cookie, company, body, ip, origin, headers } = {}) =>
    app.inject({
      method: method as 'GET',
      url,
      remoteAddress: ip ?? '198.51.100.1',
      headers: {
        ...(origin === null ? {} : { origin: origin ?? 'https://reimbear.example' }),
        ...(cookie === undefined ? {} : { cookie }),
        ...(company === undefined ? {} : { 'x-company-id': company }),
        ...headers,
      },
      ...(body === undefined ? {} : { payload: body as object }),
    })

  return {
    app,
    deps: app.deps,
    mailbox: mailboxAt(mail.apiUrl),
    env,
    call,
    stop: async () => {
      await work?.stop()
      await app.close()
      removeFiles()
    },
  }
}

const SNAPSHOTS = join(import.meta.dirname, '..', 'route-snapshots')

/** One route as the files of `test/route-snapshots` list it. */
export function snapshotLine(route: ReturnType<typeof declaredRoutes>[number]): string {
  const { method, url, access, crossSite, rateLimit, personLimit } = route
  const limit = rateLimit ? `${rateLimit.max}/${rateLimit.windowSeconds} ${rateLimit.counts}` : '-'
  // Of a request that only reads, nothing counts.
  const counted = method === 'GET' || method === 'HEAD' ? undefined : personLimit
  const ofPerson = counted ? [`${counted.max}/${counted.windowSeconds} ${counted.name}`] : []
  return [`${method} ${url}`, access, limit, ...(crossSite ? ['cross-site'] : []), ...ofPerson].join(' | ')
}

/**
 * The lines of every file of `test/route-snapshots`, sorted: the routes that the server must have. The routes of the
 * files `<area>.open.json` exist only while anyone may sign up.
 */
export function committedRoutes(signups: 'closed' | 'open'): string[] {
  return readdirSync(SNAPSHOTS)
    .filter((file) => file.endsWith('.json') && (signups === 'open' || !file.endsWith('.open.json')))
    .flatMap((file) => JSON.parse(readFileSync(join(SNAPSHOTS, file), 'utf8')) as string[])
    .sort()
}
