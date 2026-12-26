import pg from 'pg'
import { cleanupTask } from '../apps/api/src/auth/cleanup.ts'
import { startBackgroundWork } from '../apps/api/src/background.ts'
import { businessTasks } from '../apps/api/src/business/register.ts'
import { loadConfig } from '../apps/api/src/config.ts'
import { closeConnectionsOnStop } from '../apps/api/src/connections.ts'
import { buildServer } from '../apps/api/src/server.ts'
import { createGeoapifyMaps } from '../packages/maps/src/index.ts'
import { createClaudeReader } from '../packages/reading/src/index.ts'
import { isInstallation, sharedEnvironment } from './support/environment.ts'

// The real server, on what the global setup started, for the installation that the first argument names. Two things
// differ. No DNS knows the domains of the tests, so the TXT records that the product asks for are answered from its own
// database. And receipts are read, addresses found and ways measured by what stands in for the providers, at addresses
// that no setting of the product has.

const name = process.argv[2]
if (!isInstallation(name)) throw new Error('Name the installation')
const { server, superuserUrl, readingUrl, mapsUrl } = sharedEnvironment().installations[name]
const database = new pg.Pool({ connectionString: superuserUrl, max: 1 })

const RECORD = '_reimbear-verify.'

/** The TXT records of a name, as if every company had published what the product showed it. */
async function resolveTxt(name: string): Promise<string[][]> {
  if (!name.startsWith(RECORD)) return []
  const { rows } = await database.query<{ challenge: string }>(
    'select challenge from auth.sso_domain where domain = $1',
    [name.slice(RECORD.length)],
  )
  return rows.map(({ challenge }) => [`reimbear-verify=${challenge}`])
}

// Only what the global setup gives: a variable of this machine, such as a key for a paid service, never gets in.
const config = loadConfig(server)
const app = await buildServer(config, { resolveTxt })
app.deps.readerFor = ({ apiKey }) => createClaudeReader({ apiKey, baseUrl: readingUrl })
app.deps.mapsFor = ({ apiKey }) => createGeoapifyMaps({ apiKey, baseUrl: mapsUrl })
const closeConnections = closeConnectionsOnStop(app)
await app.listen({ host: config.host, port: config.port })
const work = await startBackgroundWork({
  config,
  outbox: app.deps.outbox,
  log: app.log,
  tasks: [cleanupTask(app.deps, app.log), ...businessTasks(app.deps)],
  queueOptions: { pollingIntervalSeconds: 0.5 },
})

process.once('SIGTERM', async () => {
  closeConnections()
  await work.stop()
  await app.close()
  await database.end()
})
