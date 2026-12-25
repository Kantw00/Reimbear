import { loadConfig } from './config.ts'
import { buildServer } from './server.ts'

const config = loadConfig(process.env)
const app = await buildServer(config)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close())
}

// The server runs in a container and is reached through the proxy, so it listens on every interface.
await app.listen({ host: '0.0.0.0', port: config.port })
