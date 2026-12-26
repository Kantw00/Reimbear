import { rm } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { frameReader, readJob, writeAnswer } from './protocol.ts'
import { createRenderer, type RendererOptions } from './render.ts'

// The program of the preview container. It has no network, no secret and no data: files come in and pictures go out
// through one Unix socket, on a volume that it shares with the application.

type ServiceOptions = Omit<RendererOptions, 'socket'> & { socket: string }

/** Opens the files that come through the socket, each connection bringing one. */
export async function startService({ socket, ...options }: ServiceOptions): Promise<{ stop(): Promise<void> }> {
  const renderer = createRenderer({ ...options, socket: null })
  const connections = new Set<Socket>()

  async function serve(connection: Socket): Promise<void> {
    try {
      const reader = frameReader(connection)
      const { job, bytes } = await readJob(reader)
      // A client that went away waits for nothing, so its file does not keep the place of the next one.
      const abandoned = new AbortController()
      void reader.hungUp().then(() => abandoned.abort())
      writeAnswer(connection, await renderer.render(job, bytes, abandoned.signal))
      connection.end()
    } catch {
      connection.destroy()
    }
  }

  const server = createServer((connection) => {
    connections.add(connection)
    connection.on('close', () => connections.delete(connection))
    connection.on('error', () => connection.destroy())
    void serve(connection)
  })

  // A service that was killed leaves its socket behind, and the address would stay taken.
  await rm(socket, { force: true })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    // The application runs as another user. Only the two containers can reach the volume.
    server.listen({ path: socket, readableAll: true, writableAll: true }, resolve)
  })

  return {
    async stop() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      await renderer.stop()
      for (const connection of connections) connection.destroy()
      await closed
    },
  }
}

if (import.meta.main) {
  const socket = process.env.PREVIEW_SOCKET
  if (!socket) {
    process.stderr.write('Configuration error: PREVIEW_SOCKET must be the path of the socket to listen on\n')
    process.exitCode = 1
  } else {
    const service = await startService({ socket })
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void service.stop())
  }
}
