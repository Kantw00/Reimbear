import { STATUS_CODES } from 'node:http'
import swagger from '@fastify/swagger'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.ts'

/** The version of the API contract, which changes independently of the package version. */
const API_VERSION = '0.0.0'

/**
 * The HTTP status that a thrown value asks for, read as Fastify reads it. Only an error that names a client error
 * status (4xx) or a server error status (5xx) is given it. Anything else is an unexpected failure: 500.
 */
function statusOf(thrown: unknown): number {
  if (!(thrown instanceof Error)) return 500
  const { statusCode, status } = thrown as { statusCode?: unknown; status?: unknown }
  for (const candidate of [statusCode, status]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate <= 599) {
      return candidate
    }
  }
  return 500
}

/** Builds the server without starting it: the caller decides when it listens. */
export async function buildServer(config: Config): Promise<FastifyInstance> {
  const app = Fastify()

  // The message of an unexpected error can hold connection details or other secrets, so a server error is answered
  // with a fixed body. A client error (validation, not found...) is written for the client and keeps its detail.
  // This handler is set before any route or plugin, so that all of them inherit it.
  app.setErrorHandler((error, request, reply) => {
    const statusCode = statusOf(error)
    reply.code(statusCode)
    if (statusCode < 500) return reply.send(error)

    request.log.error({ err: error }, 'The request failed')
    return reply.send({
      statusCode,
      error: STATUS_CODES[statusCode] ?? STATUS_CODES[500],
      message: 'The server could not complete the request',
    })
  })

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Reimbear API', version: API_VERSION },
      servers: [{ url: config.publicUrl.origin }],
    },
  })

  app.get(
    '/api/health',
    {
      schema: {
        summary: 'Reports that the server is running',
        response: {
          200: {
            description: 'The server is running',
            type: 'object',
            required: ['status'],
            properties: { status: { type: 'string', enum: ['ok'] } },
          },
        },
      },
    },
    async () => ({ status: 'ok' }),
  )

  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger())

  return app
}
