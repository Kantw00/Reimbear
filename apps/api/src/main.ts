import { type Config, loadConfig } from './config.ts'
import { buildServer } from './server.ts'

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

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close())
  }

  await app.listen({ host: config.host, port: config.port })
}
