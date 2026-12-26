import { cleanupTask } from './auth/cleanup.ts'
import { type PeriodicTask, startBackgroundWork } from './background.ts'
import { businessTasks } from './business/register.ts'
import { type Config, loadConfig } from './config.ts'
import { closeConnectionsOnStop } from './connections.ts'
import { buildServer } from './server.ts'

/** How long the server may take to finish what it is doing when it is asked to stop. */
const STOP_LIMIT_MS = 15_000

/**
 * Reads the configuration from the environment. A mistake in it is for the operator to fix, so it is reported in
 * one line: a stack trace would bury the message and say nothing more.
 */
function readConfig(): Config | undefined {
  try {
    return loadConfig(process.env)
  } catch (error) {
    process.stderr.write(`Configuration error: ${error instanceof Error ? error.message : String(error)}\n`)
    return undefined
  }
}

const config = readConfig()
if (config === undefined) {
  process.exitCode = 1
} else {
  const app = await buildServer(config)
  const { deps, log } = app
  const tasks: PeriodicTask[] = [cleanupTask(deps, log), ...businessTasks(deps)]
  const closeConnections = closeConnectionsOnStop(app)

  let backgroundWork: ReturnType<typeof startBackgroundWork> | undefined
  let stopping = false

  /** Ends the background work first: it uses the connections to the database, which the server closes. */
  async function stop(): Promise<void> {
    // The timer does not keep the process alive, so a server that stops in time exits by itself, with code 0.
    setTimeout(() => {
      log.error('The server did not stop in time')
      process.exit(1)
    }, STOP_LIMIT_MS).unref()
    closeConnections()
    try {
      const work = await backgroundWork
      await work?.stop()
      await app.close()
    } catch (error) {
      log.error({ err: error }, 'The server did not stop properly')
      process.exit(1)
    }
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      if (stopping) return
      stopping = true
      void stop()
    })
  }

  await app.listen({ host: config.host, port: config.port })
  // It never rejects, and the server answers while it starts.
  if (!stopping) backgroundWork = startBackgroundWork({ config, outbox: deps.outbox, log, tasks })
}
