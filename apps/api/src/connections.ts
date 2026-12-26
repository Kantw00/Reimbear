import type { FastifyInstance } from 'fastify'

/**
 * Lets the server stop as soon as the requests it is answering are done. Closing a server closes the connections that
 * are idle at that moment and waits for the others, which clients and proxies keep open after their answer.
 *
 * Call this before the server listens, and the function that it returns when the server starts to stop: from then on,
 * each connection closes once its answer is sent.
 */
export function closeConnectionsOnStop(app: FastifyInstance): () => void {
  let stopping = false
  // The client learns that it must send its next request on another connection.
  app.addHook('onSend', async (_request, reply) => {
    if (stopping) reply.header('connection', 'close')
  })
  // The headers of an answer that is sent in parts may have left before the server was asked to stop.
  app.addHook('onResponse', async (request) => {
    if (stopping) request.raw.socket.end()
  })
  return () => {
    stopping = true
  }
}
